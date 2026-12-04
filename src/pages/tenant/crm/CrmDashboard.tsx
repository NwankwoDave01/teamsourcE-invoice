import { ArrowRight, CalendarClock, CircleCheck, Plus, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCrmActivities, useCrmLeads } from "@/hooks/useCrm";
import { format } from "date-fns";

const pipelineStages = ["New", "Contacted", "Qualified", "Unqualified", "Converted"] as const;

export default function CrmDashboard() {
  const leadsQuery = useCrmLeads();
  const activitiesQuery = useCrmActivities();
  const leads = leadsQuery.data ?? [];
  const activities = activitiesQuery.data ?? [];
  const today = new Date();

  const openLeads = leads.filter((lead) => lead.status !== "Converted" && lead.status !== "Unqualified");
  const dueLeads = openLeads.filter((lead) => lead.follow_up_at && new Date(lead.follow_up_at) <= today);
  const upcoming = activities.filter((activity) => activity.completed_at === null && activity.due_at)
    .sort((a, b) => new Date(a.due_at!).getTime() - new Date(b.due_at!).getTime())
    .slice(0, 5);

  const loading = leadsQuery.isLoading || activitiesQuery.isLoading;
  const failed = leadsQuery.isError || activitiesQuery.isError;

  return (
    <div>
      <PageHeader title="CRM" description="Track prospects, follow-ups and customer relationships." actions={
        <Button asChild size="sm"><Link to="/app/crm/leads"><Plus data-icon="inline-start" />Add lead</Link></Button>
      } />
      <CrmNavigation />
      <main className="flex flex-col gap-6 p-6">
        {failed && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">CRM data could not be loaded. Confirm the CRM database migration is installed and your company access is active.</p>}
        <section aria-label="CRM summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
              <CardTitle className="text-sm font-medium">Open leads</CardTitle>
              <UsersRound aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-16" /> : <p className="text-3xl font-semibold tabular-nums">{openLeads.length}</p>}
              <p className="mt-1 text-sm text-muted-foreground">Prospects not yet converted or closed</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
              <CardTitle className="text-sm font-medium">Follow-ups due</CardTitle>
              <CalendarClock aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-16" /> : <p className="text-3xl font-semibold tabular-nums">{dueLeads.length}</p>}
              <p className="mt-1 text-sm text-muted-foreground">Lead follow-ups due now or overdue</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
              <CardTitle className="text-sm font-medium">Converted customers</CardTitle>
              <CircleCheck aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-16" /> : <p className="text-3xl font-semibold tabular-nums">{leads.filter((lead) => lead.status === "Converted").length}</p>}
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
                const count = leads.filter((lead) => lead.status === stage).length;
                const max = Math.max(...pipelineStages.map((item) => leads.filter((lead) => lead.status === item).length), 1);
                return <div key={stage} className="flex items-center gap-3">
                  <span className="w-24 text-sm text-muted-foreground">{stage}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${stage} leads`} aria-valuenow={count} aria-valuemin={0} aria-valuemax={max}>
                    <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.max(count / max * 100, count ? 5 : 0)}%` }} />
                  </div>
                  <span className="w-8 text-right text-sm font-medium tabular-nums">{count}</span>
                </div>;
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Upcoming follow-ups</CardTitle><CardDescription>Open tasks and scheduled activity.</CardDescription></CardHeader>
            <CardContent className="flex flex-col gap-3">
              {loading ? <Skeleton className="h-32 w-full" /> : upcoming.length === 0 ? (
                <p className="py-5 text-sm text-muted-foreground">No upcoming activities. Log a call, email, meeting or task to keep the next step visible.</p>
              ) : upcoming.map((activity) => (
                <div key={activity.id} className="flex items-start justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{activity.subject}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{activity.activity_type} · {format(new Date(activity.due_at!), "MMM d, yyyy · h:mm a")}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{new Date(activity.due_at!) < today ? "Overdue" : "Upcoming"}</span>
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
