import { useEffect, useMemo, useState } from "react";
import { CalendarClock, Check, Clock3, Loader2, Plus } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { CrmActivityFormDialog } from "@/components/crm/CrmActivityFormDialog";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmActivity, useUpdateCrmActivity } from "@/hooks/useCrm";
import { useCrmActivitiesPage } from "@/hooks/useCrmPagedLists";
import type { CrmActivitySearchRow } from "@/integrations/supabase/appSchema";
import { createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";

const emptyActivities: CrmActivitySearchRow[] = [];
function activityDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : format(date, "MMM d, yyyy · h:mm a");
}

export default function CrmActivities() {
  const { user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const [searchParams] = useSearchParams();
  const initialLeadId = searchParams.get("lead") ?? undefined;
  const initialContactId = searchParams.get("contact") ?? undefined;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.activities.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("activities"));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const activitiesQuery = useCrmActivitiesPage({ search, filters, sort, page, pageSize });
  const teamQuery = useTeam();
  const createActivity = useCreateCrmActivity();
  const updateActivity = useUpdateCrmActivity();
  const activities = activitiesQuery.data?.rows ?? emptyActivities;
  const totalCount = activitiesQuery.data?.totalCount ?? 0;
  const pageCount = activitiesQuery.data?.pageCount ?? 1;
  const isCompanyAdmin = roles.includes("company_admin");
  const isStaffUser = roles.includes("staff_user");
  const isFinanceOfficer = roles.includes("finance_officer");
  const crmProfiles = crmAccess.data?.profiles ?? [];
  const canCreateLeadActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep"].includes(profile));
  const canCreateCustomerActivity = isCompanyAdmin || isFinanceOfficer || crmProfiles.includes("crm_admin");
  const canCreateContactActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
  const canOpenActivityDialog = canCreateLeadActivity || canCreateCustomerActivity || canCreateContactActivity;
  useEffect(() => {
    if ((initialLeadId && canCreateLeadActivity) || (initialContactId && canCreateContactActivity)) setDialogOpen(true);
  }, [initialLeadId, initialContactId, canCreateLeadActivity, canCreateContactActivity]);
  const dynamicOptions = useMemo(() => ({
    users: [
      ...(teamQuery.data?.members ?? []).map((member) => ({ value: member.user_id, label: member.display_name || member.email || "Team member" })),
      ...(!isCompanyAdmin && user ? [{ value: user.id, label: "Me" }] : []),
    ],
  }), [teamQuery.data?.members, isCompanyAdmin, user]);
  const loading = activitiesQuery.isLoading;

  useEffect(() => {
    if (!activitiesQuery.isLoading && page > pageCount) setPage(pageCount);
  }, [activitiesQuery.isLoading, page, pageCount]);

  const saveActivity = async (input: Parameters<typeof createActivity.mutateAsync>[0]) => {
    try { await createActivity.mutateAsync(input); toast.success("Activity saved"); }
    catch (error) { throw new Error(error instanceof Error ? error.message : "Activity could not be saved."); }
  };
  const markComplete = async (id: string) => {
    try { await updateActivity.mutateAsync({ id, completed_at: new Date().toISOString() }); toast.success("Follow-up completed"); }
    catch (error) { toast.error("Follow-up could not be updated", { description: error instanceof Error ? error.message : "Try again." }); }
  };

  return (
    <div>
      <PageHeader title="Activities & follow-ups" description="Keep calls, emails, meetings, notes and next steps attached to the right record." actions={canOpenActivityDialog ? <Button size="sm" onClick={() => setDialogOpen(true)}><Plus data-icon="inline-start" />Log activity</Button> : undefined} />
      <CrmNavigation />
      <main className="flex flex-col gap-4 p-6">
        {activitiesQuery.isError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">CRM activity data could not be loaded. Confirm your company access and CRM database connection.</p>}
        <Card className="p-3">
          <CrmSavedViewsToolbar
            moduleKey="activities"
            search={search}
            onSearchChange={(value) => { setSearch(value); setPage(1); }}
            searchPlaceholder="Search subject, details, lead, contact or account"
            filters={filters}
            onFiltersChange={(value) => { setFilters(value); setPage(1); }}
            sort={sort}
            onSortChange={(value) => { setSort(value); setPage(1); }}
            visibleColumns={visibleColumns}
            onVisibleColumnsChange={setVisibleColumns}
            showColumnSelector={false}
            dynamicOptions={dynamicOptions}
          />
        </Card>
        <section aria-label="Activity history" className="flex flex-col gap-3">
          {loading ? <Card><CardContent className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activity history</CardContent></Card>
            : activities.length === 0 ? <Card><CardContent className="flex flex-col items-center gap-3 p-12 text-center"><span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Clock3 className="h-5 w-5" /></span><div><h2 className="font-medium">{totalCount ? "No activities match your search" : "No activities recorded"}</h2><p className="mt-1 text-sm text-muted-foreground">Calls, emails, meetings, notes and follow-up tasks appear here.</p></div>{!totalCount && canOpenActivityDialog && <Button size="sm" onClick={() => setDialogOpen(true)}><Plus data-icon="inline-start" />Log first activity</Button>}</CardContent></Card>
              : activities.map((activity) => {
                const relatedName = activity.deal_id
                  ? activity.deal_title || "Deal"
                  : activity.lead_id ? activity.lead_business_name || activity.lead_name || "Lead"
                    : activity.contact_id ? activity.contact_name || "Contact" : activity.customer_name || "Customer account";
                const isOpen = !activity.completed_at;
                const canComplete = isCompanyAdmin
                  || (isStaffUser && activity.assigned_user_id === user?.id)
                  || (isFinanceOfficer && activity.created_by === user?.id)
                  || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
                const relatedUrl = activity.deal_id ? `/app/crm/deals/${activity.deal_id}`
                  : activity.lead_id ? `/app/crm/leads/${activity.lead_id}`
                    : activity.contact_id ? `/app/crm/contacts/${activity.contact_id}` : "/app/customers";
                return <Card key={activity.id}><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6"><div className="flex min-w-0 gap-3"><span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><Clock3 className="h-4 w-4" /></span><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="font-medium">{activity.subject}</h2><Badge variant="outline">{activity.activity_type}</Badge>{isOpen ? <Badge variant="secondary">Open</Badge> : <Badge variant="outline">Completed</Badge>}</div><p className="mt-1 text-sm text-muted-foreground">{activity.details || "No additional details."}</p><p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5" />{activity.due_at ? activityDate(activity.due_at) : `Logged ${activityDate(activity.created_at)}`}</span><Link className="font-medium text-primary hover:underline" to={relatedUrl}>{relatedName}</Link></p></div></div>{isOpen && canComplete && <Button className="shrink-0 self-start" size="sm" variant="outline" disabled={updateActivity.isPending} onClick={() => void markComplete(activity.id)}>{updateActivity.isPending ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Check data-icon="inline-start" />}Mark complete</Button>}</CardContent></Card>;
              })}
        </section>
        <Card><CrmPagination page={page} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} /></Card>
      </main>
      <CrmActivityFormDialog open={dialogOpen} onOpenChange={setDialogOpen} allowLeadActivities={canCreateLeadActivity} allowCustomerActivities={canCreateCustomerActivity} allowContactActivities={canCreateContactActivity} initialLeadId={initialLeadId} initialContactId={initialContactId} currentUserId={user?.id ?? ""} isPending={createActivity.isPending} onSave={saveActivity} />
    </div>
  );
}
