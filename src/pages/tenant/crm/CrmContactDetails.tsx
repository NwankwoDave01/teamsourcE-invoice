import { useEffect, useMemo, useState } from "react";
import { Loader2, Pencil, Plus } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { CrmDetailsCard, CrmLongText, CrmNextActivityCard, CrmRecordLayout } from "@/components/crm/CrmRecordLayout";
import { CrmRecordMoreMenu } from "@/components/crm/CrmRecordMoreMenu";
import { CrmNextActivity } from "@/components/crm/CrmRecordPreview";
import { CrmCustomFieldsCard } from "@/components/crm/CrmCustomFieldFacts";
import { CrmTimeline } from "@/components/crm/CrmTimeline";
import { CrmContactFormDialog } from "@/components/crm/CrmContactFormDialog";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmNotesPanel } from "@/components/crm/CrmNotesPanel";
import { CrmAttachmentsPanel } from "@/components/crm/CrmAttachmentsPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useCanCompleteCrmActivity } from "@/hooks/useCanCompleteCrmActivity";
import { useCrmNextActivity } from "@/hooks/useCrmNextActivity";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmContact, useUpdateCrmContact, type CrmContactInput } from "@/hooks/useCrm";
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
  const { markDone, isSaving } = useMarkActivityDone();
  const nextQuery = useCrmNextActivity("contact_id", id);
  const canCompleteActivity = useCanCompleteCrmActivity();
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
        toast.success("Contact updated");
        return contactId;
      }
      const created = await createContact.mutateAsync(input);
      toast.success("Contact updated");
      return created.id;
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Contact could not be saved.");
    }
  };

  if (contactQuery.isLoading) return <div className="p-10 text-sm text-muted-foreground">Loading contact…</div>;
  if (contactQuery.isError || !contact) {
    return <div className="p-6"><Link to="/app/crm/contacts" className="text-sm text-primary hover:underline">Back to contacts</Link><p className="mt-4 text-sm text-muted-foreground">This contact could not be found or is not available to your account.</p></div>;
  }

  const logActivityPath = `/app/crm/activities?contact=${contact.id}`;

  return (
    <>
      <CrmRecordLayout
        backTo="/app/crm/contacts"
        backLabel="Contacts"
        title={contact.full_name}
        badges={<>
          <Badge variant={contact.is_active ? "secondary" : "outline"}>{contact.is_active ? "Active" : "Inactive"}</Badge>
          {contact.is_primary && <Badge variant="outline">Primary contact</Badge>}
        </>}
        actions={<>
          {canLogActivity && <Button asChild variant="outline" size="sm"><Link to={logActivityPath}><Plus data-icon="inline-start" />Log activity</Link></Button>}
          {canEdit && <Button size="sm" onClick={() => setFormOpen(true)}><Pencil data-icon="inline-start" />Edit contact</Button>}
          <CrmRecordMoreMenu moduleKey="contacts" id={contact.id} name={contact.full_name} />
        </>}
        facts={[
          { label: "Account", value: account ? <Link className="text-primary hover:underline" to={`/app/crm/accounts/${account.id}`}>{account.name}</Link> : null },
          { label: "Job title", value: contact.job_title },
          { label: "Email", value: contact.email && <a className="text-primary hover:underline" href={`mailto:${contact.email}`}>{contact.email}</a> },
          { label: "Phone", value: contact.phone && <a className="text-primary hover:underline" href={`tel:${contact.phone}`}>{contact.phone}</a> },
          { label: "Owner", value: contact.assigned_user_id === user?.id ? "Me" : contact.assigned_user_id ? memberNames.get(contact.assigned_user_id) ?? "Team member" : "Unassigned" },
        ]}
        next={
          <CrmNextActivityCard action={canLogActivity && <Button asChild size="sm" variant="ghost"><Link to={logActivityPath}><Plus data-icon="inline-start" />Plan activity</Link></Button>}>
            <CrmNextActivity activity={nextQuery.data ?? null} isLoading={nextQuery.isLoading} isError={nextQuery.isError} isSaving={isSaving} onComplete={nextQuery.data && canCompleteActivity(nextQuery.data) ? markDone : undefined} />
          </CrmNextActivityCard>
        }
        tabs={[
          {
            value: "activity",
            label: activityCount > 0 ? `Activity (${activityCount})` : "Activity",
            content: <div className="space-y-3">
              {activitiesQuery.isError && <p role="alert" className="text-sm text-destructive">This contact’s activity couldn’t be loaded. Refresh the page to try again.</p>}
              {activitiesQuery.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activity</div>
                : !(activitiesQuery.isError && activities.length === 0) && (
                  <CrmTimeline
                    emptyMessage="No activity yet."
                    onComplete={markDone}
                    isSaving={isSaving}
                    items={activities.map((activity) => ({
                      id: activity.id,
                      kind: "activity" as const,
                      title: activity.subject,
                      description: activity.details,
                      occurredAt: activity.created_at,
                      dueAt: activity.due_at,
                      badge: activity.activity_type,
                      completed: Boolean(activity.completed_at),
                      canComplete: canCompleteActivity(activity),
                    }))}
                  />
                )}
              {activityCount > 0 && <CrmPagination page={page} pageSize={pageSize} totalCount={activityCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />}
            </div>,
          },
          { value: "notes", label: "Notes", content: <CrmNotesPanel link={{ contactId: contact.id }} canWrite={canLogActivity} /> },
          { value: "documents", label: "Documents", content: <CrmAttachmentsPanel link={{ contactId: contact.id }} canWrite={canLogActivity} /> },
        ]}
      >
        <CrmDetailsCard
          title="Contact details"
          facts={[
            { label: "Department", value: contact.department },
            { label: "Contact type", value: contact.is_primary ? "Primary contact" : "Additional contact" },
            { label: "Created", value: dateLabel(contact.created_at) },
          ]}
        >
          {contact.notes && <CrmLongText label="Notes">{contact.notes}</CrmLongText>}
        </CrmDetailsCard>
        <CrmCustomFieldsCard moduleKey="contacts" recordId={contact.id} />
        <CrmDetailsCard
          title="Account"
          facts={account ? [
            { label: "Name", value: <Link className="font-medium text-primary hover:underline" to={`/app/crm/accounts/${account.id}`}>{account.name}</Link> },
            { label: "Email", value: account.email },
            { label: "Phone", value: account.phone },
          ] : undefined}
        >
          {!account && <p className="text-muted-foreground">No linked account available.</p>}
        </CrmDetailsCard>
      </CrmRecordLayout>
      <CrmContactFormDialog open={formOpen} onOpenChange={setFormOpen} contact={contact} members={assignmentTargets.data ?? []} currentUserId={user?.id ?? ""} canAssign={canAssign} isPending={updateContact.isPending} onSave={saveContact} />
    </>
  );
}
