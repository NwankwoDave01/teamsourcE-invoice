import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Building2, CalendarClock, ClipboardList, ContactRound, Loader2, Mail, Pencil, Phone } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmTimeline, type CrmTimelineItem } from "@/components/crm/CrmTimeline";
import { CrmLeadFormDialog } from "@/components/crm/CrmLeadFormDialog";
import { CrmActivityFormDialog } from "@/components/crm/CrmActivityFormDialog";
import { LeadConversionDialog } from "@/components/crm/LeadConversionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useConvertCrmLead, useCreateCrmActivity, useUpdateCrmLead, type CrmLeadInput } from "@/hooks/useCrm";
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

  const nextAction = nextActionQuery.data ?? null;

  const saveLead = async (input: CrmLeadInput, leadId?: string) => {
    if (!leadId) return;
    try {
      await updateLead.mutateAsync({ ...input, id: leadId });
      toast.success("Lead updated");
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
    <div>
      <PageHeader title={lead.business_name || lead.full_name} description={`${lead.full_name} · ${lead.source}`} actions={
        <div className="flex flex-wrap gap-2">
          {canLogActivity && <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><ClipboardList data-icon="inline-start" />Log activity</Button>}
          {canEdit && <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}><Pencil data-icon="inline-start" />Edit lead</Button>}
          {canConvert && <Button size="sm" onClick={() => setConversionOpen(true)}>Convert to customer</Button>}
        </div>
      } />
      <CrmNavigation />
      <main className="flex flex-col gap-5 p-6">
        <Button asChild variant="ghost" size="sm" className="w-fit px-0"><Link to="/app/crm/leads"><ArrowLeft data-icon="inline-start" />Back to leads</Link></Button>
        <section className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
          <Card>
            <CardHeader><CardTitle className="text-base">Lead information</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div><p className="text-xs text-muted-foreground">Contact name</p><p className="mt-1 font-medium">{lead.full_name}</p></div>
              <div><p className="text-xs text-muted-foreground">Business</p><p className="mt-1 font-medium">{lead.business_name || "Not provided"}</p></div>
              <div className="flex items-center gap-2 text-sm"><Mail className="h-4 w-4 text-muted-foreground" />{lead.email || "No email"}</div>
              <div className="flex items-center gap-2 text-sm"><Phone className="h-4 w-4 text-muted-foreground" />{lead.phone || "No phone"}</div>
              <div><p className="text-xs text-muted-foreground">TIN</p><p className="mt-1 text-sm">{lead.tin || "Not provided"}</p></div>
              <div><p className="text-xs text-muted-foreground">Lead source</p><p className="mt-1 text-sm">{lead.source}</p></div>
              <div className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">Status</span><Badge variant={lead.status === "Qualified" ? "default" : lead.status === "Unqualified" ? "destructive" : "secondary"}>{lead.status}</Badge></div>
              <div><p className="text-xs text-muted-foreground">Owner</p><p className="mt-1 text-sm">{lead.assigned_user_id === user?.id ? "Me" : lead.assigned_user_id ? memberNames.get(lead.assigned_user_id) ?? "Team member" : "Unassigned"}</p></div>
              <div><p className="text-xs text-muted-foreground">Created</p><p className="mt-1 text-sm">{dateLabel(lead.created_at)}</p></div>
              <div><p className="text-xs text-muted-foreground">Lead follow-up date</p><p className="mt-1 text-sm">{dateLabel(lead.follow_up_at)}</p></div>
              {lead.notes && <div className="sm:col-span-2 border-t pt-3"><p className="text-xs text-muted-foreground">Notes</p><p className="mt-1 whitespace-pre-wrap text-sm">{lead.notes}</p></div>}
            </CardContent>
          </Card>
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Next action</CardTitle></CardHeader>
              <CardContent>
                {nextActionQuery.isLoading ? <p className="text-sm text-muted-foreground">Checking open activities…</p>
                  : nextActionQuery.isError ? <div className="flex flex-col gap-1"><p role="alert" className="text-sm text-destructive">Could not check open activities. Refresh and try again.</p>{lead.follow_up_at && <p className="text-sm text-muted-foreground">Lead follow-up: {dateLabel(lead.follow_up_at)}</p>}</div>
                    : nextAction ? <div className="flex flex-col gap-2"><div className="flex items-center gap-2"><CalendarClock className="h-4 w-4 text-muted-foreground" /><span className="font-medium">{nextAction.subject}</span></div><p className="text-sm text-muted-foreground">Due {dateLabel(nextAction.due_at)}</p><Badge variant="secondary">{nextAction.activity_type}</Badge></div>
                      : lead.follow_up_at ? <div className="flex items-center gap-2 text-sm"><CalendarClock className="h-4 w-4 text-muted-foreground" />Lead follow-up: {dateLabel(lead.follow_up_at)}</div>
                        : <p className="text-sm text-muted-foreground">No next action is scheduled. Add an activity with a due date.</p>}
                {canLogActivity && <Button className="mt-4 w-full" size="sm" variant="outline" onClick={() => setActivityOpen(true)}>Add next activity</Button>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-base">Related customer records</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-3">
                {account ? <Link to="/app/customers" className="flex items-start gap-2 text-sm text-primary hover:underline"><Building2 className="mt-0.5 h-4 w-4" /><span>{account.name}<span className="block text-xs text-muted-foreground">Customer account</span></span></Link> : <p className="text-sm text-muted-foreground">This lead has not been converted to a customer account.</p>}
                {contact ? <Link to={`/app/crm/contacts/${contact.id}`} className="flex items-start gap-2 text-sm text-primary hover:underline"><ContactRound className="mt-0.5 h-4 w-4" /><span>{contact.full_name}<span className="block text-xs text-muted-foreground">Linked contact</span></span></Link> : null}
                {detailQuery.data.relatedDeals.length > 0 && <div className="border-t pt-3"><p className="mb-2 text-xs font-medium text-muted-foreground">Related deals</p><div className="flex flex-col gap-2">{detailQuery.data.relatedDeals.map((deal) => <Link key={deal.id} to={`/app/crm/deals/${deal.id}`} className="text-sm text-primary hover:underline">{deal.title}<span className="ml-2 text-xs text-muted-foreground">{deal.currency} {Number(deal.amount).toLocaleString()}</span></Link>)}</div></div>}
                {lead.converted_at && <p className="text-xs text-muted-foreground">Converted {dateLabel(lead.converted_at)}</p>}
              </CardContent>
            </Card>
          </div>
        </section>
        <Card>
          <CardHeader><div className="flex items-center justify-between gap-3"><div><CardTitle className="text-base">Relationship timeline</CardTitle><p className="mt-1 text-sm text-muted-foreground">Lead activity and, after conversion, the linked contact and account interactions.</p></div><Badge variant="outline">Loaded {timelineItems.length} events</Badge></div></CardHeader>
          <CardContent>
            {timelineQuery.isError && <p role="alert" className="mb-3 text-sm text-destructive">The lead timeline could not be loaded. Refresh and try again.</p>}
            {timelineQuery.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading relationship timeline</div>
              : <CrmTimeline items={timelineItems} emptyMessage="No activity has been recorded for this lead yet." />}
          </CardContent>
        </Card>
      </main>
      <CrmLeadFormDialog open={editOpen} onOpenChange={setEditOpen} lead={lead} members={assignmentTargets} currentUserId={user?.id ?? ""} canAssign={assignmentTargets.length > 0} isPending={updateLead.isPending} onSave={saveLead} />
      <CrmActivityFormDialog open={activityOpen} onOpenChange={setActivityOpen} allowLeadActivities={canLogActivity} allowCustomerActivities={false} allowContactActivities={false} initialLeadId={lead.id} currentUserId={user?.id ?? ""} isPending={createActivity.isPending} onSave={saveActivity} />
      <LeadConversionDialog open={conversionOpen} onOpenChange={setConversionOpen} lead={lead} isPending={convertLead.isPending} onConvert={convert} />
    </div>
  );
}
