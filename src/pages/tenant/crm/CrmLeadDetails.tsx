import { useEffect, useMemo, useState } from "react";
import { Loader2, Pencil, Plus } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { CrmDetailsCard, CrmLongText, CrmNextActivityCard, CrmRecordLayout, CrmRelatedCard } from "@/components/crm/CrmRecordLayout";
import { CrmRecordMoreMenu } from "@/components/crm/CrmRecordMoreMenu";
import { CrmNextActivity } from "@/components/crm/CrmRecordPreview";
import { CrmCustomFieldsCard } from "@/components/crm/CrmCustomFieldFacts";
import { CrmTimeline, type CrmTimelineItem } from "@/components/crm/CrmTimeline";
import { CrmLeadFormDialog } from "@/components/crm/CrmLeadFormDialog";
import { CrmActivityFormDialog } from "@/components/crm/CrmActivityFormDialog";
import { CrmApprovalPanel } from "@/components/crm/CrmApprovalPanel";
import { CrmNotesPanel } from "@/components/crm/CrmNotesPanel";
import { CrmAttachmentsPanel } from "@/components/crm/CrmAttachmentsPanel";
import { LeadConversionDialog } from "@/components/crm/LeadConversionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useConvertCrmLead, useCreateCrmActivity, useUpdateCrmLead, type CrmLeadInput } from "@/hooks/useCrm";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { useCrmLeadDetail, useCrmLeadNextAction, useCrmLeadTimeline } from "@/hooks/useCrmRecordDetails";
import type { TeamMember } from "@/lib/tenantAdmin";

const emptyMembers: TeamMember[] = [];
function dateLabel(value: string | null) {
  if (!value) return "Not set";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Not set" : format(parsed, "MMM d, yyyy · h:mm a");
}

export default function CrmLeadDetails() {
  const { id } = useParams<{ id: string }>();
  const { user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const detailQuery = useCrmLeadDetail(id);
  const timelineQuery = useCrmLeadTimeline(id);
  const nextActionQuery = useCrmLeadNextAction(id);
  const teamQuery = useTeam();
  const updateLead = useUpdateCrmLead();
  const convertLead = useConvertCrmLead();
  const createActivity = useCreateCrmActivity();
  const { markDone, isSaving } = useMarkActivityDone();
  const [editOpen, setEditOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [conversionOpen, setConversionOpen] = useState(false);
  const lead = detailQuery.data?.lead ?? null;
  const assignmentTargetsQuery = useCrmAssignmentTargets("crm.leads.assign", lead?.assigned_user_id ?? null, Boolean(lead));
  const assignmentTargets = assignmentTargetsQuery.data ?? [];
  const members = teamQuery.data?.members ?? emptyMembers;
  const isAdmin = roles.includes("company_admin");
  const isStaff = roles.includes("staff_user");
  const isFinanceOfficer = roles.includes("finance_officer");
  const crmProfiles = crmAccess.data?.profiles ?? [];
  const canLogActivity = Boolean(lead && (isAdmin || isStaff || isFinanceOfficer || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep"].includes(profile))));
  const canEdit = Boolean(lead && lead.status !== "Converted" && (isAdmin || crmProfiles.includes("crm_admin") || crmProfiles.includes("sales_manager") || ((isStaff || crmProfiles.includes("sales_rep")) && lead.assigned_user_id === user?.id)));
  const canConvert = Boolean(lead && !isFinanceOfficer && lead.status !== "Converted" && lead.status !== "Unqualified"
    && (isAdmin || crmProfiles.includes("crm_admin") || crmProfiles.includes("sales_manager") || ((isStaff || crmProfiles.includes("sales_rep")) && lead.assigned_user_id === user?.id)));
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const activities = timelineQuery.data ?? [];

  useEffect(() => {
    if (id) {
      setEditOpen(false);
      setActivityOpen(false);
      setConversionOpen(false);
    }
  }, [id]);

  const timelineItems = useMemo<CrmTimelineItem[]>(() => {
    if (!lead) return [];
    const items: CrmTimelineItem[] = [
      { id: `created-${lead.id}`, kind: "created", title: "Lead created", description: `Source: ${lead.source}`, occurredAt: lead.created_at },
      ...activities.map((activity) => ({
        id: activity.id,
        kind: "activity" as const,
        title: activity.subject,
        description: activity.details,
        occurredAt: activity.created_at,
        dueAt: activity.due_at,
        badge: activity.activity_type,
        completed: Boolean(activity.completed_at),
      })),
    ];
    if (lead.converted_at) items.push({
      id: `converted-${lead.id}`,
      kind: "converted",
      title: "Lead converted to customer",
      description: detailQuery.data?.convertedAccount?.name ?? "Customer account created or linked",
      occurredAt: lead.converted_at,
    });
    return items.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
  }, [lead, activities, detailQuery.data?.convertedAccount?.name]);

  const saveLead = async (input: CrmLeadInput, leadId?: string) => {
    if (!leadId) throw new Error("Lead could not be updated.");
    try {
      await updateLead.mutateAsync({ ...input, id: leadId });
      toast.success("Lead updated");
      return leadId;
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Lead could not be updated.");
    }
  };

  const saveActivity = async (input: Parameters<typeof createActivity.mutateAsync>[0]) => {
    try {
      await createActivity.mutateAsync(input);
      toast.success("Activity added to lead timeline");
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Activity could not be saved.");
    }
  };

  const convert = async (leadId: string, customerId?: string) => {
    try {
      await convertLead.mutateAsync({ leadId, existingCustomerId: customerId });
      toast.success("Lead converted", { description: "The customer account and contact are now linked to this lead." });
      setConversionOpen(false);
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Lead conversion could not be completed.");
    }
  };

  if (detailQuery.isLoading) return <div className="flex items-center gap-2 p-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading lead…</div>;
  if (detailQuery.isError || !lead) return <div className="p-6"><Link to="/app/crm/leads" className="text-sm text-primary hover:underline">Back to leads</Link><p className="mt-4 text-sm text-muted-foreground">This lead could not be found or is not available to your account.</p></div>;

  const account = detailQuery.data.convertedAccount;
  const contact = detailQuery.data.convertedContact;

  return (
    <>
      <CrmRecordLayout
        backTo="/app/crm/leads"
        backLabel="Leads"
        title={lead.business_name || lead.full_name}
        badges={<Badge variant={lead.status === "Qualified" ? "default" : lead.status === "Unqualified" ? "destructive" : "secondary"}>{lead.status}</Badge>}
        actions={<>
          {canLogActivity && <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><Plus data-icon="inline-start" />Log activity</Button>}
          {canEdit && <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}><Pencil data-icon="inline-start" />Edit lead</Button>}
          {canConvert && <Button size="sm" onClick={() => setConversionOpen(true)}>Convert to customer</Button>}
          {lead.status !== "Converted" && <CrmRecordMoreMenu moduleKey="leads" id={lead.id} name={lead.business_name || lead.full_name} />}
        </>}
        facts={[
          { label: "Contact", value: lead.full_name },
          { label: "Email", value: lead.email && <a className="text-primary hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a> },
          { label: "Phone", value: lead.phone && <a className="text-primary hover:underline" href={`tel:${lead.phone}`}>{lead.phone}</a> },
          { label: "Owner", value: lead.assigned_user_id === user?.id ? "Me" : lead.assigned_user_id ? memberNames.get(lead.assigned_user_id) ?? "Team member" : "Unassigned" },
          { label: "Source", value: lead.source },
        ]}
        next={
          <CrmNextActivityCard action={canLogActivity && <Button size="sm" variant="ghost" onClick={() => setActivityOpen(true)}><Plus data-icon="inline-start" />Plan activity</Button>}>
            <CrmNextActivity activity={nextActionQuery.data ?? null} isLoading={nextActionQuery.isLoading} isError={nextActionQuery.isError} isSaving={isSaving} onComplete={canEdit ? markDone : undefined} emptyMessage={lead.follow_up_at ? `Follow up on ${dateLabel(lead.follow_up_at)}` : "Nothing planned. Add the next step to keep this lead moving."} />
          </CrmNextActivityCard>
        }
        tabs={[
          {
            value: "activity",
            label: "Activity",
            content: <>
              {timelineQuery.isError && <p role="alert" className="mb-3 text-sm text-destructive">This lead’s activity couldn’t be loaded. Refresh the page to try again.</p>}
              {timelineQuery.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activity</div>
                : <CrmTimeline items={timelineItems} emptyMessage="No activity yet." />}
            </>,
          },
          { value: "notes", label: "Notes", content: <CrmNotesPanel link={{ leadId: lead.id }} canWrite={canLogActivity} /> },
          { value: "documents", label: "Documents", content: <CrmAttachmentsPanel link={{ leadId: lead.id }} canWrite={canLogActivity} /> },
        ]}
      >
        <CrmDetailsCard
          title="Lead details"
          facts={[
            { label: "Business", value: lead.business_name },
            { label: "TIN", value: lead.tin && <span className="font-mono text-xs">{lead.tin}</span> },
            ...(typeof lead.score === "number" ? [{ label: "Lead score", value: String(lead.score) }] : []),
            { label: "Follow-up", value: dateLabel(lead.follow_up_at) },
            { label: "Created", value: dateLabel(lead.created_at) },
            ...(lead.converted_at ? [{ label: "Converted", value: dateLabel(lead.converted_at) }] : []),
          ]}
        >
          {lead.notes && <CrmLongText label="Notes">{lead.notes}</CrmLongText>}
        </CrmDetailsCard>
        <CrmCustomFieldsCard moduleKey="leads" recordId={lead.id} />
        <CrmRelatedCard
          title="Related records"
          emptyMessage="An account, contact and deals appear here once this lead is converted."
          items={[
            ...(account ? [{ id: account.id, to: `/app/crm/accounts/${account.id}`, title: account.name, detail: "Account" }] : []),
            ...(contact ? [{ id: contact.id, to: `/app/crm/contacts/${contact.id}`, title: contact.full_name, detail: "Contact" }] : []),
            ...detailQuery.data.relatedDeals.map((deal) => ({ id: deal.id, to: `/app/crm/deals/${deal.id}`, title: deal.title, detail: `${deal.currency} ${Number(deal.amount).toLocaleString()}` })),
          ]}
        />
        <CrmApprovalPanel record={{ entityType: "lead", entityId: lead.id }} canRequest={canConvert} />
      </CrmRecordLayout>
      <CrmLeadFormDialog open={editOpen} onOpenChange={setEditOpen} lead={lead} members={assignmentTargets} currentUserId={user?.id ?? ""} canAssign={assignmentTargets.length > 0} isPending={updateLead.isPending} onSave={saveLead} />
      <CrmActivityFormDialog open={activityOpen} onOpenChange={setActivityOpen} allowLeadActivities={canLogActivity} allowCustomerActivities={false} allowContactActivities={false} initialLeadId={lead.id} currentUserId={user?.id ?? ""} isPending={createActivity.isPending} onSave={saveActivity} />
      <LeadConversionDialog open={conversionOpen} onOpenChange={setConversionOpen} lead={lead} isPending={convertLead.isPending} onConvert={convert} />
    </>
  );
}
