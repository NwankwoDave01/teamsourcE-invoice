import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Building2, CalendarClock, Check, ClipboardList, ContactRound, Loader2, Mail, Pencil, Phone } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmTimeline, type CrmTimelineItem } from "@/components/crm/CrmTimeline";
import { CrmLeadFormDialog } from "@/components/crm/CrmLeadFormDialog";
import { CrmActivityFormDialog } from "@/components/crm/CrmActivityFormDialog";
import { CrmApprovalPanel } from "@/components/crm/CrmApprovalPanel";
import { CrmNotesPanel } from "@/components/crm/CrmNotesPanel";
import { CrmAttachmentsPanel } from "@/components/crm/CrmAttachmentsPanel";
import { LeadConversionDialog } from "@/components/crm/LeadConversionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useConvertCrmLead, useCreateCrmActivity, useUpdateCrmActivity, useUpdateCrmLead, type CrmLeadInput } from "@/hooks/useCrm";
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
  const updateActivity = useUpdateCrmActivity();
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

        <Tabs defaultValue="overview" className="space-y-4">
          <TabsList className="flex-wrap">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="activities">Activities ({activities.length})</TabsTrigger>
            <TabsTrigger value="timeline">Timeline ({timelineItems.length})</TabsTrigger>
            <TabsTrigger value="notes">Notes</TabsTrigger>
            <TabsTrigger value="emails">Emails</TabsTrigger>
            <TabsTrigger value="related">Related</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="space-y-4">
            <CrmApprovalPanel record={{ entityType: "lead", entityId: lead.id }} canRequest={canConvert} />
            <section className="grid gap-4 lg:grid-cols-3">
              <Card>
                <CardHeader><CardTitle className="text-base">Lead information</CardTitle></CardHeader>
                <CardContent className="grid gap-3 text-sm">
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Contact</span><span className="font-medium">{lead.full_name}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Business</span><span>{lead.business_name || "—"}</span></div>
                  <div className="flex items-center gap-2"><Mail className="h-4 w-4 text-muted-foreground" />{lead.email || "No email"}</div>
                  <div className="flex items-center gap-2"><Phone className="h-4 w-4 text-muted-foreground" />{lead.phone || "No phone"}</div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">TIN</span><span className="font-mono text-xs">{lead.tin || "—"}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Source</span><span>{lead.source}</span></div>
                  <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Status</span><Badge variant={lead.status === "Qualified" ? "default" : lead.status === "Unqualified" ? "destructive" : "secondary"}>{lead.status}</Badge></div>
                  {typeof lead.score === "number" && <div className="flex justify-between gap-2"><span className="text-muted-foreground">Lead score</span><Badge variant="outline">{lead.score}</Badge></div>}
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Owner</span><span>{lead.assigned_user_id === user?.id ? "Me" : lead.assigned_user_id ? memberNames.get(lead.assigned_user_id) ?? "Team member" : "Unassigned"}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Created</span><span>{dateLabel(lead.created_at)}</span></div>
                  {lead.notes && <div className="border-t pt-3"><p className="text-xs text-muted-foreground">Notes</p><p className="mt-1 whitespace-pre-wrap text-sm">{lead.notes}</p></div>}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle className="text-base">Next action</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  {nextActionQuery.isLoading ? <p className="text-sm text-muted-foreground">Checking open activities…</p>
                    : nextActionQuery.isError ? <p role="alert" className="text-sm text-destructive">Could not check open activities.</p>
                      : nextAction ? (
                        <div className="rounded-md border border-border bg-muted/30 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2"><CalendarClock className="h-4 w-4 shrink-0 text-primary" /><span className="truncate font-medium">{nextAction.subject}</span></div>
                              <p className="mt-1 text-xs text-muted-foreground">Due {dateLabel(nextAction.due_at)}</p>
                              <Badge variant="secondary" className="mt-1.5 text-[10px]">{nextAction.activity_type}</Badge>
                            </div>
                            {canEdit && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 shrink-0 px-2 text-xs"
                                disabled={updateActivity.isPending}
                                onClick={() => void updateActivity.mutateAsync({ id: nextAction.id, completed_at: new Date().toISOString() }).then(() => {
                                  toast.success("Next action marked done");
                                  void nextActionQuery.refetch();
                                  void timelineQuery.refetch();
                                })}
                              >
                                <Check className="mr-1 h-3 w-3" /> Mark done
                              </Button>
                            )}
                          </div>
                        </div>
                      ) : lead.follow_up_at ? <div className="flex items-center gap-2 text-sm"><CalendarClock className="h-4 w-4 text-muted-foreground" />Lead follow-up: {dateLabel(lead.follow_up_at)}</div>
                        : <p className="text-sm text-muted-foreground">No next action is scheduled.</p>}
                  {canLogActivity && <Button className="w-full" size="sm" variant="outline" onClick={() => setActivityOpen(true)}>Add next activity</Button>}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle className="text-base">Related records</CardTitle></CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {account ? <Link to={`/app/crm/accounts/${account.id}`} className="flex items-start gap-2 text-sm text-primary hover:underline"><Building2 className="mt-0.5 h-4 w-4" /><span>{account.name}<span className="block text-xs text-muted-foreground">Account</span></span></Link> : <p className="text-sm text-muted-foreground">Not converted to an account yet.</p>}
                  {contact && <Link to={`/app/crm/contacts/${contact.id}`} className="flex items-start gap-2 text-sm text-primary hover:underline"><ContactRound className="mt-0.5 h-4 w-4" /><span>{contact.full_name}<span className="block text-xs text-muted-foreground">Linked contact</span></span></Link>}
                  {detailQuery.data.relatedDeals.length > 0 && <div className="border-t pt-3"><p className="mb-2 text-xs font-medium text-muted-foreground">Related deals</p><div className="flex flex-col gap-2">{detailQuery.data.relatedDeals.map((deal) => <Link key={deal.id} to={`/app/crm/deals/${deal.id}`} className="text-sm text-primary hover:underline">{deal.title}<span className="ml-2 text-xs text-muted-foreground">{deal.currency} {Number(deal.amount).toLocaleString()}</span></Link>)}</div></div>}
                  {lead.converted_at && <p className="text-xs text-muted-foreground">Converted {dateLabel(lead.converted_at)}</p>}
                </CardContent>
              </Card>
            </section>
          </TabsContent>

          <TabsContent value="activities">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">Activities</CardTitle>
                {canLogActivity && <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><ClipboardList className="mr-1.5 h-4 w-4" /> Log activity</Button>}
              </CardHeader>
              <CardContent className="divide-y divide-border">
                {activities.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No activities recorded yet.</p> : activities.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">{a.subject}</p>
                      <p className="text-xs text-muted-foreground">{a.activity_type} · {dateLabel(a.due_at ?? a.created_at)}</p>
                    </div>
                    <Badge variant={a.completed_at ? "outline" : "secondary"}>{a.completed_at ? "Completed" : "Open"}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="timeline">
            <Card>
              <CardHeader><div className="flex items-center justify-between gap-3"><div><CardTitle className="text-base">Relationship timeline</CardTitle><p className="mt-1 text-sm text-muted-foreground">Lead activity and, after conversion, the linked contact and account interactions.</p></div><Badge variant="outline">Loaded {timelineItems.length} events</Badge></div></CardHeader>
              <CardContent>
                {timelineQuery.isError && <p role="alert" className="mb-3 text-sm text-destructive">The lead timeline could not be loaded.</p>}
                {timelineQuery.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading relationship timeline</div>
                  : <CrmTimeline items={timelineItems} emptyMessage="No activity has been recorded for this lead yet." />}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="notes"><CrmNotesPanel link={{ leadId: lead.id }} canWrite={canLogActivity} /></TabsContent>

          <TabsContent value="emails">
            <Card>
              <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
                <Mail className="h-8 w-8 text-muted-foreground/60" />
                <h3 className="text-sm font-semibold">Email integration not configured</h3>
                <p className="max-w-md text-xs text-muted-foreground">Configure email in CRM Setup Centre → Channels to send and log emails from this lead.</p>
                <Button asChild variant="outline" size="sm" className="mt-2"><Link to="/app/crm/setup?section=channels">Configure Channels</Link></Button>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="related">
            <Card>
              <CardHeader><CardTitle className="text-base">Related records</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                {account ? <Link to={`/app/crm/accounts/${account.id}`} className="flex items-center justify-between rounded-md border p-3 hover:bg-muted/40"><span className="font-medium">{account.name}</span><Badge variant="outline">Account</Badge></Link> : <p className="text-xs text-muted-foreground">No converted account yet.</p>}
                {contact && <Link to={`/app/crm/contacts/${contact.id}`} className="flex items-center justify-between rounded-md border p-3 hover:bg-muted/40"><span className="font-medium">{contact.full_name}</span><Badge variant="outline">Contact</Badge></Link>}
                {detailQuery.data.relatedDeals.map((d) => <Link key={d.id} to={`/app/crm/deals/${d.id}`} className="flex items-center justify-between rounded-md border p-3 hover:bg-muted/40"><span className="font-medium">{d.title}</span><Badge variant="outline">{d.currency} {Number(d.amount).toLocaleString()}</Badge></Link>)}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="documents"><CrmAttachmentsPanel link={{ leadId: lead.id }} canWrite={canLogActivity} /></TabsContent>
        </Tabs>
      </main>
      <CrmLeadFormDialog open={editOpen} onOpenChange={setEditOpen} lead={lead} members={assignmentTargets} currentUserId={user?.id ?? ""} canAssign={assignmentTargets.length > 0} isPending={updateLead.isPending} onSave={saveLead} />
      <CrmActivityFormDialog open={activityOpen} onOpenChange={setActivityOpen} allowLeadActivities={canLogActivity} allowCustomerActivities={false} allowContactActivities={false} initialLeadId={lead.id} currentUserId={user?.id ?? ""} isPending={createActivity.isPending} onSave={saveActivity} />
      <LeadConversionDialog open={conversionOpen} onOpenChange={setConversionOpen} lead={lead} isPending={convertLead.isPending} onConvert={convert} />
    </div>
  );
}
