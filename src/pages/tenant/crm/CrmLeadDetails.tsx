import { useEffect, useMemo, useState } from "react";
import { Loader2, Mail, Pencil, Phone, Plus, UserCheck } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { CrmDetailsCard, CrmLongText, CrmRecordLayout, CrmRelatedCard, PanelPill } from "@/components/crm/CrmRecordLayout";
import { CrmRecordMoreMenu } from "@/components/crm/CrmRecordMoreMenu";
import { CrmCustomFieldsCard } from "@/components/crm/CrmCustomFieldFacts";
import { CrmTimeline, type CrmTimelineItem } from "@/components/crm/CrmTimeline";
import { CrmLeadFormDialog } from "@/components/crm/CrmLeadFormDialog";
import { CrmActivityFormDialog } from "@/components/crm/CrmActivityFormDialog";
import { CrmApprovalPanel } from "@/components/crm/CrmApprovalPanel";
import { LeadConversionDialog } from "@/components/crm/LeadConversionDialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useConvertCrmLead, useCreateCrmActivity, useUpdateCrmLead, type CrmLeadInput } from "@/hooks/useCrm";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { useCrmLeadDetail, useCrmLeadNextAction, useCrmLeadTimeline } from "@/hooks/useCrmRecordDetails";
import { PanelSteps } from "@/components/shared/PanelSteps";
import { formatCurrency } from "@/lib/format";
import { LEAD_STAGES, leadStage } from "@/lib/crm/look";
import { fullDay } from "@/lib/crm/when";
import type { TeamMember } from "@/lib/tenantAdmin";

const emptyMembers: TeamMember[] = [];
const LEAD_STEPS = LEAD_STAGES.filter((stage) => stage.value !== "Unqualified");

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
      { id: `created-${lead.id}`, kind: "created", title: "Added as a lead", description: `Came from: ${lead.source}`, occurredAt: lead.created_at },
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
      title: "Became a customer",
      description: detailQuery.data?.convertedAccount?.name ?? null,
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
      toast.success("Activity saved");
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Activity could not be saved.");
    }
  };

  const convert = async (leadId: string, customerId?: string) => {
    try {
      await convertLead.mutateAsync({ leadId, existingCustomerId: customerId });
      toast.success("They are now a customer", { description: "The company and its contact are ready to use." });
      setConversionOpen(false);
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Lead conversion could not be completed.");
    }
  };

  if (detailQuery.isLoading) return <div className="flex items-center gap-2 p-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading lead…</div>;
  if (detailQuery.isError || !lead) return <div className="p-6"><Link to="/app/crm/leads" className="text-sm text-primary hover:underline">Back to leads</Link><p className="mt-4 text-sm text-muted-foreground">This lead could not be found or is not available to your account.</p></div>;

  const name = lead.business_name || lead.full_name;
  const converted = lead.status === "Converted";
  const stepIndex = LEAD_STEPS.findIndex((stage) => stage.value === lead.status);
  const account = detailQuery.data.convertedAccount;
  const contact = detailQuery.data.convertedContact;

  return (
    <>
      <CrmRecordLayout
        backTo="/app/crm/leads"
        backLabel="Leads"
        title={name}
        pills={<PanelPill>{leadStage(lead.status).label}</PanelPill>}
        eyebrow={`Came from: ${lead.source}`}
        line={<>
          {lead.business_name && <span>{lead.full_name}</span>}
          {lead.email && <a className="inline-flex min-w-0 items-center gap-1.5 break-all" href={`mailto:${lead.email}`}><Mail aria-hidden className="h-4 w-4 shrink-0" />{lead.email}</a>}
          {lead.phone && <a className="inline-flex items-center gap-1.5" href={`tel:${lead.phone}`}><Phone aria-hidden className="h-4 w-4 shrink-0" />{lead.phone}</a>}
        </>}
        actions={<>
          {canLogActivity && <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><Plus data-icon="inline-start" />Log activity</Button>}
          {canEdit && <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}><Pencil data-icon="inline-start" />Edit lead</Button>}
          {!converted && <CrmRecordMoreMenu moduleKey="leads" id={lead.id} name={name} />}
        </>}
        next={converted ? undefined : {
          activity: nextActionQuery.data ?? null, isLoading: nextActionQuery.isLoading, isError: nextActionQuery.isError, isSaving,
          onComplete: canEdit ? markDone : undefined,
          plan: canLogActivity ? { onClick: () => setActivityOpen(true) } : undefined,
          emptyMessage: lead.follow_up_at ? `Follow up on ${fullDay(lead.follow_up_at)}.` : "Nothing planned. Add the next step to keep this lead moving.",
        }}
        steps={lead.status !== "Unqualified" && <PanelSteps label="Lead progress" steps={LEAD_STEPS.map((stage, index) => ({
          label: stage.label,
          state: converted || index < stepIndex ? "done" : index === stepIndex ? "now" : "todo",
          hint: stage.value === "New" ? `Added ${fullDay(lead.created_at)}` : stage.value === "Converted" ? (converted ? fullDay(lead.converted_at) : "Not yet") : stage.hint,
        }))} />}
        link={{ leadId: lead.id }}
        canWrite={canLogActivity}
        history={{
          content: <>
            {timelineQuery.isError && <p role="alert" className="mb-3 text-sm text-destructive">This lead’s activity couldn’t be loaded. Refresh the page to try again.</p>}
            {timelineQuery.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activity</div>
              : <CrmTimeline items={timelineItems} emptyMessage="No activity yet." />}
          </>,
        }}
      >
        {canConvert && (
          <section className="rounded-2xl border border-primary/20 bg-accent p-5 text-sm">
            <h3 className="text-base font-semibold">Ready to buy?</h3>
            <p className="mt-1 text-muted-foreground">Make them a customer. Their details are copied for you.</p>
            <Button size="sm" className="mt-3" onClick={() => setConversionOpen(true)}><UserCheck data-icon="inline-start" />Make a customer</Button>
          </section>
        )}
        {(account || contact || detailQuery.data.relatedDeals.length > 0) && (
          <CrmRelatedCard
            title="As a customer"
            emptyMessage="Nothing linked yet."
            items={[
              ...(account ? [{ id: account.id, to: `/app/crm/accounts/${account.id}`, title: account.name, note: "Company", avatar: true }] : []),
              ...(contact ? [{ id: contact.id, to: `/app/crm/contacts/${contact.id}`, title: contact.full_name, note: "Contact", avatar: true }] : []),
              ...detailQuery.data.relatedDeals.map((deal) => ({ id: deal.id, to: `/app/crm/deals/${deal.id}`, title: deal.title, note: "Deal", detail: <span className="font-medium tabular-nums text-foreground">{formatCurrency(Number(deal.amount), deal.currency, 0)}</span> })),
            ]}
          />
        )}
        <CrmDetailsCard
          title="Details"
          facts={[
            { label: "Looked after by", value: lead.assigned_user_id === user?.id ? "Me" : lead.assigned_user_id ? memberNames.get(lead.assigned_user_id) ?? "Team member" : "Nobody yet" },
            { label: "TIN", value: lead.tin && <span className="font-mono text-xs">{lead.tin}</span> },
            ...(typeof lead.score === "number" ? [{ label: "Lead score", value: String(lead.score) }] : []),
            { label: "Follow-up date", value: fullDay(lead.follow_up_at) },
            { label: "Added", value: fullDay(lead.created_at) },
          ]}
        >
          {lead.notes && <CrmLongText label="About this lead">{lead.notes}</CrmLongText>}
        </CrmDetailsCard>
        <CrmCustomFieldsCard moduleKey="leads" recordId={lead.id} />
        <CrmApprovalPanel record={{ entityType: "lead", entityId: lead.id }} canRequest={canConvert} />
      </CrmRecordLayout>
      <CrmLeadFormDialog open={editOpen} onOpenChange={setEditOpen} lead={lead} members={assignmentTargets} currentUserId={user?.id ?? ""} canAssign={assignmentTargets.length > 0} isPending={updateLead.isPending} onSave={saveLead} />
      <CrmActivityFormDialog open={activityOpen} onOpenChange={setActivityOpen} allowLeadActivities={canLogActivity} allowCustomerActivities={false} allowContactActivities={false} initialLeadId={lead.id} currentUserId={user?.id ?? ""} isPending={createActivity.isPending} onSave={saveActivity} />
      <LeadConversionDialog open={conversionOpen} onOpenChange={setConversionOpen} lead={lead} isPending={convertLead.isPending} onConvert={convert} />
    </>
  );
}
