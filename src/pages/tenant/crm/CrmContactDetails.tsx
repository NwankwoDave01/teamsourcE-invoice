import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Building2, CalendarClock, Check, Clock3, Loader2, Mail, Pencil, Phone } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmContactFormDialog } from "@/components/crm/CrmContactFormDialog";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmContact, useUpdateCrmActivity, useUpdateCrmContact, type CrmContactInput } from "@/hooks/useCrm";
import { useCrmContactActivitiesPage, useCrmContactDetail } from "@/hooks/useCrmContactDetails";
import type { TeamMember } from "@/lib/tenantAdmin";

const emptyMembers: TeamMember[] = [];
function dateLabel(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "MMM d, yyyy · h:mm a");
}

export default function CrmContactDetails() {
  const { id } = useParams<{ id: string }>();
  const { user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const contactQuery = useCrmContactDetail(id);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  useEffect(() => { setPage(1); }, [id]);
  const activitiesQuery = useCrmContactActivitiesPage(id, page, pageSize);
  const teamQuery = useTeam();
  const createContact = useCreateCrmContact();
  const updateContact = useUpdateCrmContact();
  const updateActivity = useUpdateCrmActivity();
  const [formOpen, setFormOpen] = useState(false);
  const contact = contactQuery.data?.contact ?? null;
  const assignmentTargets = useCrmAssignmentTargets("crm.contacts.assign", contact?.assigned_user_id);
  const account = contactQuery.data?.account ?? null;
  const activities = activitiesQuery.data?.rows ?? [];
  const activityCount = activitiesQuery.data?.totalCount ?? 0;
  const canAssign = (assignmentTargets.data?.length ?? 0) > 0;
  const teamManager = crmAccess.data?.profiles.includes("sales_manager") === true;
  const ownProfile = crmAccess.data?.profiles.some((profile) => ["sales_rep", "sales_support"].includes(profile)) === true;
  const canLogActivity = roles.includes("company_admin") || roles.includes("finance_officer") || roles.includes("staff_user") || crmAccess.data?.profiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile)) === true;
  const canEdit = canAssign || teamManager || (contact?.assigned_user_id === user?.id && (roles.includes("staff_user") || ownProfile));
  const members = teamQuery.data?.members ?? emptyMembers;
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);

  useEffect(() => {
    const pages = Math.max(1, Math.ceil(activityCount / pageSize));
    if (!activitiesQuery.isLoading && page > pages) setPage(pages);
  }, [activityCount, activitiesQuery.isLoading, page, pageSize]);

  const saveContact = async (input: CrmContactInput, contactId?: string) => {
    try {
      if (contactId) {
        const { customer_id, ...updates } = input;
        void customer_id;
        await updateContact.mutateAsync({ ...updates, id: contactId });
      } else await createContact.mutateAsync(input);
      toast.success("Contact updated");
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Contact could not be saved.");
    }
  };

  const markComplete = async (activityId: string) => {
    try {
      await updateActivity.mutateAsync({ id: activityId, completed_at: new Date().toISOString() });
      toast.success("Activity completed");
    } catch (error) {
      toast.error("Activity could not be completed", { description: error instanceof Error ? error.message : "Try again." });
    }
  };

  if (contactQuery.isLoading) return <div className="p-10 text-sm text-muted-foreground">Loading contact…</div>;
  if (contactQuery.isError || !contact) {
    return <div className="p-6"><Link to="/app/crm/contacts" className="text-sm text-primary hover:underline">Back to contacts</Link><p className="mt-4 text-sm text-muted-foreground">This contact could not be found or is not available to your account.</p></div>;
  }

  return (
    <div>
      <PageHeader title={contact.full_name} description={[contact.job_title, contact.department].filter(Boolean).join(" · ") || "Contact profile"} actions={<div className="flex gap-2">{canLogActivity && <Button asChild variant="outline" size="sm"><Link to={`/app/crm/activities?contact=${contact.id}`}>Log activity</Link></Button>}{canEdit && <Button size="sm" onClick={() => setFormOpen(true)}><Pencil data-icon="inline-start" />Edit contact</Button>}</div>} />
      <CrmNavigation />
      <main className="flex flex-col gap-5 p-6">
        <Button asChild variant="ghost" size="sm" className="w-fit px-0"><Link to="/app/crm/contacts"><ArrowLeft data-icon="inline-start" />Back to contacts</Link></Button>
        <section className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <Card><CardHeader><CardTitle className="text-base">Contact information</CardTitle></CardHeader><CardContent className="flex flex-col gap-3 text-sm">
            <div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">Status</span><Badge variant={contact.is_active ? "secondary" : "outline"}>{contact.is_active ? "Active" : "Inactive"}</Badge></div>
            <div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">Contact type</span><span>{contact.is_primary ? "Primary contact" : "Additional contact"}</span></div>
            <div className="flex items-center gap-2"><Mail className="h-4 w-4 text-muted-foreground" />{contact.email || "No email added"}</div>
            <div className="flex items-center gap-2"><Phone className="h-4 w-4 text-muted-foreground" />{contact.phone || "No phone added"}</div>
            <div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">Owner</span><span>{contact.assigned_user_id === user?.id ? "Me" : contact.assigned_user_id ? memberNames.get(contact.assigned_user_id) ?? "Team member" : "Unassigned"}</span></div>
            {contact.notes && <div className="border-t border-border pt-3"><p className="mb-1 text-muted-foreground">Notes</p><p className="whitespace-pre-wrap">{contact.notes}</p></div>}
          </CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Customer account</CardTitle></CardHeader><CardContent className="flex flex-col gap-3 text-sm">
            <div className="flex items-center gap-2 font-medium"><Building2 className="h-4 w-4 text-muted-foreground" />{account?.name ?? "Customer account"}</div>
            <p className="text-muted-foreground">{account?.email || "No account email"}</p>
            <p className="text-muted-foreground">{account?.phone || "No account phone"}</p>
            <Link to="/app/customers" className="text-primary hover:underline">Open customer accounts</Link>
          </CardContent></Card>
        </section>
        <Card><CardHeader><div className="flex items-center justify-between gap-3"><div><CardTitle className="text-base">Activity timeline</CardTitle><p className="mt-1 text-sm text-muted-foreground">Calls, emails, meetings, notes and tasks linked to this person.</p></div>{canLogActivity && <Button asChild size="sm" variant="outline"><Link to={`/app/crm/activities?contact=${contact.id}`}>Log activity</Link></Button>}</div></CardHeader>
          <CardContent className="flex flex-col gap-3">
            {activitiesQuery.isError && <p role="alert" className="text-sm text-destructive">The contact activity timeline could not be loaded.</p>}
            {activitiesQuery.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading timeline</div>
              : activities.length === 0 ? <p className="py-6 text-sm text-muted-foreground">No activities have been recorded for this contact yet.</p>
              : activities.map((activity) => <div key={activity.id} className="flex flex-col gap-3 border-b border-border pb-3 last:border-0 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><Clock3 className="h-4 w-4 text-muted-foreground" /><span className="font-medium">{activity.subject}</span><Badge variant="outline">{activity.activity_type}</Badge><Badge variant={activity.completed_at ? "outline" : "secondary"}>{activity.completed_at ? "Completed" : "Open"}</Badge></div><p className="mt-1 text-sm text-muted-foreground">{activity.details || "No additional details."}</p><p className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarClock className="h-3.5 w-3.5" />{activity.due_at ? dateLabel(activity.due_at) : `Logged ${dateLabel(activity.created_at)}`}</p></div>
                {!activity.completed_at && (roles.includes("company_admin") || (roles.includes("staff_user") && activity.assigned_user_id === user?.id) || (roles.includes("finance_officer") && activity.created_by === user?.id) || crmAccess.data?.profiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile))) && <Button size="sm" variant="outline" disabled={updateActivity.isPending} onClick={() => void markComplete(activity.id)}><Check data-icon="inline-start" />Mark complete</Button>}
              </div>)}
            <CrmPagination page={page} pageSize={pageSize} totalCount={activityCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
          </CardContent>
        </Card>
      </main>
      <CrmContactFormDialog open={formOpen} onOpenChange={setFormOpen} contact={contact} members={assignmentTargets.data ?? []} currentUserId={user?.id ?? ""} canAssign={canAssign} isPending={updateContact.isPending} onSave={saveContact} />
    </div>
  );
}
