import { ArrowRight, CalendarClock, CircleCheck, Plus, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCrmDashboardMetrics } from "@/hooks/useCrmMetrics";
import { format } from "date-fns";

const pipelineStages = ["New", "Contacted", "Qualified", "Unqualified", "Converted"] as const;

export default function CrmDashboard() {
  const metricsQuery = useCrmDashboardMetrics();
  const metrics = metricsQuery.data;
  const today = new Date();
  const loading = metricsQuery.isLoading;
  const failed = metricsQuery.isError;
  const statusCounts = metrics?.statusCounts ?? {};
  const maxStatusCount = Math.max(...pipelineStages.map((stage) => statusCounts[stage] ?? 0), 1);

  return (
    <div>
      <PageHeader title="CRM" description="Track prospects, follow-ups and customer relationships." actions={
        <Button asChild size="sm"><Link to="/app/crm/leads"><Plus data-icon="inline-start" />Add lead</Link></Button>
      } />
      <CrmNavigation />
      <main className="flex flex-col gap-6 p-6">
        {failed && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">CRM summary could not be loaded. Confirm your company access and CRM database connection.</p>}
        <section aria-label="CRM summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
              <CardTitle className="text-sm font-medium">Open leads</CardTitle>
              <UsersRound aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-16" /> : <p className="text-3xl font-semibold tabular-nums">{metrics?.openLeadsCount ?? 0}</p>}
              <p className="mt-1 text-sm text-muted-foreground">Prospects not yet converted or closed</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
              <CardTitle className="text-sm font-medium">Follow-ups due</CardTitle>
              <CalendarClock aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-16" /> : <p className="text-3xl font-semibold tabular-nums">{metrics?.dueFollowupsCount ?? 0}</p>}
              <p className="mt-1 text-sm text-muted-foreground">Lead follow-ups due now or overdue</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
              <CardTitle className="text-sm font-medium">Converted customers</CardTitle>
              <CircleCheck aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-16" /> : <p className="text-3xl font-semibold tabular-nums">{metrics?.convertedLeadsCount ?? 0}</p>}
              <p className="mt-1 text-sm text-muted-foreground">Linked to the existing Customers directory</p>
            </CardContent>
          </Card>
        </section>

        <section className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div><CardTitle>Lead pipeline</CardTitle><CardDescription>Current progression across records you can access.</CardDescription></div>
              <Button asChild variant="ghost" size="sm"><Link to="/app/crm/leads">View leads <ArrowRight data-icon="inline-end" /></Link></Button>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {loading ? <Skeleton className="h-32 w-full" /> : pipelineStages.map((stage) => {
                const count = statusCounts[stage] ?? 0;
                return <div key={stage} className="flex items-center gap-3">
                  <span className="w-24 text-sm text-muted-foreground">{stage}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${stage} leads`} aria-valuenow={count} aria-valuemin={0} aria-valuemax={maxStatusCount}>
                    <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.max(count / maxStatusCount * 100, count ? 5 : 0)}%` }} />
                  </div>
                  <span className="w-8 text-right text-sm font-medium tabular-nums">{count}</span>
                </div>;
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Upcoming follow-ups</CardTitle><CardDescription>Open tasks and scheduled activity.</CardDescription></CardHeader>
            <CardContent className="flex flex-col gap-3">
              {loading ? <Skeleton className="h-32 w-full" /> : (metrics?.upcomingActivities.length ?? 0) === 0 ? (
                <p className="py-5 text-sm text-muted-foreground">No upcoming activities. Log a call, email, meeting or task to keep the next step visible.</p>
              ) : metrics?.upcomingActivities.map((activity) => (
                <div key={activity.id} className="flex items-start justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{activity.subject}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{activity.activity_type} · {format(new Date(activity.due_at), "MMM d, yyyy · h:mm a")}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{new Date(activity.due_at) < today ? "Overdue" : "Upcoming"}</span>
                </div>
              ))}
              <Button asChild variant="outline" size="sm" className="mt-2"><Link to="/app/crm/activities">Open activities</Link></Button>
            </CardContent>
          </Card>
        </section>
      </main>
    </div>
  );
}
