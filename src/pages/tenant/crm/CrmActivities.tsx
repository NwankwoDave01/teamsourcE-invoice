import { useMemo, useState } from "react";
import { CalendarClock, Check, Clock3, Loader2, Plus } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { CrmActivityFormDialog } from "@/components/crm/CrmActivityFormDialog";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useCustomers, useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmActivity, useCrmActivities, useCrmContacts, useCrmLeads, useUpdateCrmActivity } from "@/hooks/useCrm";
import type { CrmActivity, CrmContact, CrmLead } from "@/integrations/supabase/appSchema";
import type { DBCustomer } from "@/hooks/useCompanyData";
import { createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";

const emptyActivities: CrmActivity[] = [];
const emptyLeads: CrmLead[] = [];
const emptyContacts: CrmContact[] = [];
const emptyCustomers: DBCustomer[] = [];
function activityDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : format(date, "MMM d, yyyy · h:mm a");
}

export default function CrmActivities() {
  const { user, roles } = useAuth();
  const [searchParams] = useSearchParams();
  const initialLeadId = searchParams.get("lead") ?? undefined;
  const initialContactId = searchParams.get("contact") ?? undefined;
  const [dialogOpen, setDialogOpen] = useState(Boolean(initialLeadId || initialContactId));
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.activities.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("activities"));
  const activitiesQuery = useCrmActivities({ search, filters, sort });
  const leadsQuery = useCrmLeads();
  const contactsQuery = useCrmContacts();
  const customersQuery = useCustomers();
  const teamQuery = useTeam();
  const createActivity = useCreateCrmActivity();
  const updateActivity = useUpdateCrmActivity();
  const activities = activitiesQuery.data ?? emptyActivities;
  const leads = leadsQuery.data ?? emptyLeads;
  const contacts = contactsQuery.data ?? emptyContacts;
  const customers = customersQuery.data ?? emptyCustomers;
  const isCompanyAdmin = roles.includes("company_admin");
  const isStaffUser = roles.includes("staff_user");
  const isFinanceOfficer = roles.includes("finance_officer");
  const canCreateCustomerActivity = isCompanyAdmin || isFinanceOfficer;
  const canCreateContactActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser;

  const relatedNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const lead of leads) names.set(`lead:${lead.id}`, lead.business_name || lead.full_name);
    for (const customer of customers) names.set(`customer:${customer.id}`, customer.name);
    for (const contact of contacts) names.set(`contact:${contact.id}`, contact.full_name);
    return names;
  }, [customers, contacts, leads]);
  const dynamicOptions = useMemo(() => ({
    users: (teamQuery.data?.members ?? []).map((m) => ({ value: m.user_id, label: m.display_name || m.email || "Team member" })),
    leads: leads.map((l) => ({ value: l.id, label: l.business_name || l.full_name })),
    contacts: contacts.map((c) => ({ value: c.id, label: c.full_name })),
    customers: customers.map((c) => ({ value: c.id, label: c.name })),
  }), [teamQuery.data?.members, leads, contacts, customers]);
  const filtered = activities;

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
      <PageHeader title="Activities & follow-ups" description="Keep calls, emails, meetings, notes and next steps attached to the right record." actions={<Button size="sm" onClick={() => setDialogOpen(true)}><Plus data-icon="inline-start" />Log activity</Button>} />
      <CrmNavigation />
      <main className="flex flex-col gap-4 p-6">
        {(activitiesQuery.isError || leadsQuery.isError || contactsQuery.isError || customersQuery.isError) && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">CRM activity data could not be loaded. Confirm your company access and CRM database connection.</p>}
        <Card className="p-3">
          <CrmSavedViewsToolbar
            moduleKey="activities"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search activity subject or details"
            filters={filters}
            onFiltersChange={setFilters}
            sort={sort}
            onSortChange={setSort}
            visibleColumns={visibleColumns}
            onVisibleColumnsChange={setVisibleColumns}
            showColumnSelector={false}
            dynamicOptions={dynamicOptions}
          />
        </Card>
        <section aria-label="Activity history" className="flex flex-col gap-3">
          {activitiesQuery.isLoading ? <Card><CardContent className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activity history</CardContent></Card>
            : filtered.length === 0 ? <Card><CardContent className="flex flex-col items-center gap-3 p-12 text-center"><span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Clock3 className="h-5 w-5" /></span><div><h2 className="font-medium">{activities.length ? "No activities match your search" : "No activities recorded"}</h2><p className="mt-1 text-sm text-muted-foreground">Calls, emails, meetings, notes and follow-up tasks appear here.</p></div>{!activities.length && <Button size="sm" onClick={() => setDialogOpen(true)}><Plus data-icon="inline-start" />Log first activity</Button>}</CardContent></Card>
              : filtered.map((activity) => {
                const related = activity.lead_id ? `lead:${activity.lead_id}` : activity.contact_id ? `contact:${activity.contact_id}` : `customer:${activity.customer_id}`;
                const relatedName = relatedNames.get(related) ?? (activity.lead_id ? "Lead" : activity.contact_id ? "Contact" : "Customer account");
                const isOpen = !activity.completed_at;
                const canComplete = isCompanyAdmin
                  || (isStaffUser && activity.assigned_user_id === user?.id)
                  || (isFinanceOfficer && activity.created_by === user?.id);
                const relatedUrl = activity.lead_id ? "/app/crm/leads" : activity.contact_id ? `/app/crm/contacts/${activity.contact_id}` : "/app/customers";
                return <Card key={activity.id}><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6"><div className="flex min-w-0 gap-3"><span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><Clock3 className="h-4 w-4" /></span><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="font-medium">{activity.subject}</h2><Badge variant="outline">{activity.activity_type}</Badge>{isOpen ? <Badge variant="secondary">Open</Badge> : <Badge variant="outline">Completed</Badge>}</div><p className="mt-1 text-sm text-muted-foreground">{activity.details || "No additional details."}</p><p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5" />{activity.due_at ? activityDate(activity.due_at) : `Logged ${activityDate(activity.created_at)}`}</span><Link className="font-medium text-primary hover:underline" to={relatedUrl}>{relatedName}</Link></p></div></div>{isOpen && canComplete && <Button className="shrink-0 self-start" size="sm" variant="outline" disabled={updateActivity.isPending} onClick={() => void markComplete(activity.id)}>{updateActivity.isPending ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Check data-icon="inline-start" />}Mark complete</Button>}</CardContent></Card>;
              })}
        </section>
      </main>
      <CrmActivityFormDialog open={dialogOpen} onOpenChange={setDialogOpen} leads={leads} customers={customers} contacts={contacts} allowCustomerActivities={canCreateCustomerActivity} allowContactActivities={canCreateContactActivity} initialLeadId={initialLeadId} initialContactId={initialContactId} currentUserId={user?.id ?? ""} isPending={createActivity.isPending} onSave={saveActivity} />
    </div>
  );
}
