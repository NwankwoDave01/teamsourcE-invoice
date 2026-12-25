import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, Building2, CalendarClock, Check, ContactRound, Loader2, Mail, Pencil, Plus, UserRound } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmAsyncRecordSelect } from "@/components/crm/CrmAsyncRecordSelect";
import { CrmTimeline, type CrmTimelineItem } from "@/components/crm/CrmTimeline";
import { CrmStageTransitionDialog } from "@/components/crm/CrmStageTransitionDialog";
import { CrmApprovalPanel } from "@/components/crm/CrmApprovalPanel";
import { CrmNotesPanel } from "@/components/crm/CrmNotesPanel";
import { CrmAttachmentsPanel } from "@/components/crm/CrmAttachmentsPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmActivity, useUpdateCrmActivity } from "@/hooks/useCrm";
import { useCrmDealDetail, useCrmDealNextAction, useCrmDealTimeline } from "@/hooks/useCrmRecordDetails";
import { useCrmPipelineStages, useCrmPipelines, useMoveCrmDealStage, useUpdateCrmDeal, useCrmPipelineStageRequirements, type CrmDealUpdateInput } from "@/hooks/useCrmDeals";
import type { CrmActivityType, CrmDealSearchRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import type { CrmPipelineStageRequirement } from "@/lib/crm/pipelineExperience";
import { getMissingStageRequiredFields } from "@/lib/crm/pipelineExperience";
import type { TeamMember } from "@/lib/tenantAdmin";

const EMPTY_MEMBERS: TeamMember[] = [];
const ACTIVITY_TYPES: CrmActivityType[] = ["Call", "Email", "Meeting", "Note", "Task"];

function dateLabel(value: string | null) {
  if (!value) return "Not set";
  const parsed = new Date(value.includes("T") ? value : `${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? "Not set" : format(parsed, "MMM d, yyyy · h:mm a");
}

function money(amount: number, currency: string) {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(amount) || 0); }
  catch { return `${currency} ${(Number(amount) || 0).toLocaleString()}`; }
}

export default function CrmDealDetails() {
  const { id } = useParams<{ id: string }>();
  const { user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const detailQuery = useCrmDealDetail(id);
  const deal = detailQuery.data ?? null;
  const timelineQuery = useCrmDealTimeline(id);
  const nextActionQuery = useCrmDealNextAction(id);
  const stagesQuery = useCrmPipelineStages(deal?.pipeline_id);
  const stageRequirementsQuery = useCrmPipelineStageRequirements(deal?.pipeline_id);
  const pipelinesQuery = useCrmPipelines();
  const teamQuery = useTeam();
  const assignmentTargets = useCrmAssignmentTargets("crm.deals.assign", deal?.owner_id);
  const updateDeal = useUpdateCrmDeal();
  const moveDeal = useMoveCrmDealStage();
  const createActivity = useCreateCrmActivity();
  const updateActivity = useUpdateCrmActivity();
  const [editOpen, setEditOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [pendingTransition, setPendingTransition] = useState<{ deal: CrmDealSearchRow; stage: CrmPipelineStage; requirements: CrmPipelineStageRequirement | null } | null>(null);
  const [draft, setDraft] = useState({
    title: "", account_id: "", contact_id: "", owner_id: "", description: "", amount: "0", currency: "NGN", expected_close_date: "",
  });
  const [activityDraft, setActivityDraft] = useState({
    activity_type: "Call" as CrmActivityType, subject: "", details: "", due_at: "",
  });

  const isAdmin = roles.includes("company_admin");
  const isStaff = roles.includes("staff_user");
  const isFinanceOfficer = roles.includes("finance_officer");
  const crmProfiles = crmAccess.data?.profiles ?? [];
  const canManage = Boolean(deal && (isAdmin || crmProfiles.includes("crm_admin") || crmProfiles.includes("sales_manager") || ((isStaff || crmProfiles.includes("sales_rep")) && deal.owner_id === user?.id)));
  const canLogActivity = Boolean(deal && (canManage || isFinanceOfficer));
  const stages = stagesQuery.data ?? [];
  const pipelineName = pipelinesQuery.data?.find((pipeline) => pipeline.id === deal?.pipeline_id)?.name ?? "Sales pipeline";
  const members = teamQuery.data?.members ?? EMPTY_MEMBERS;
  const assignableMembers = assignmentTargets.data ?? [];
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const stageById = useMemo(() => new Map(stages.map((stage) => [stage.id, stage])), [stages]);
  const requirementsByStage = useMemo(() => new Map((stageRequirementsQuery.data ?? []).map((item) => [item.stage_id, item])), [stageRequirementsQuery.data]);
  const timelineRows = timelineQuery.data ?? [];

  useEffect(() => {
    if (!deal) return;
    setDraft({
      title: deal.title,
      account_id: deal.account_id,
      contact_id: deal.contact_id ?? "",
      owner_id: deal.owner_id,
      description: deal.description ?? "",
      amount: String(deal.amount),
      currency: deal.currency,
      expected_close_date: deal.expected_close_date ?? "",
    });
  }, [deal?.id, deal?.title, deal?.account_id, deal?.contact_id, deal?.owner_id, deal?.description, deal?.amount, deal?.currency, deal?.expected_close_date]);

  useEffect(() => {
    if (id) {
      setEditOpen(false);
      setActivityOpen(false);
      setPendingTransition(null);
    }
  }, [id]);

  const timelineItems = useMemo<CrmTimelineItem[]>(() => {
    const events: CrmTimelineItem[] = timelineRows.map((row) => {
      if (row.event_type === "stage_change") {
        const toName = row.to_stage_id ? stageById.get(row.to_stage_id)?.name : null;

        // The database records deal creation as the initial stage-history row.
        // Render that row once instead of adding a second synthetic event.
        if (row.from_stage_id === null) {
          return {
            id: row.event_id,
            kind: "created" as const,
            title: "Deal created",
            description: toName
              ? `Initial stage: ${toName}${deal?.account_name ? ` · Linked to ${deal.account_name}` : ""}`
              : deal?.account_name ? `Linked to ${deal.account_name}` : row.change_reason,
            occurredAt: row.occurred_at,
            badge: "Initial stage",
          };
        }

        const fromName = stageById.get(row.from_stage_id)?.name ?? "Previous stage";
        return {
          id: row.event_id,
          kind: "stage_change" as const,
          title: `Stage changed: ${fromName} → ${toName ?? "New stage"}`,
          description: [
            row.change_reason,
            row.transition_checklist?.length ? "Checklist completed: " + row.transition_checklist.map((item) => item.label).join(", ") : null,
          ].filter(Boolean).join(" · ") || null,
          occurredAt: row.occurred_at,
          badge: "Stage change",
        };
      }
      return {
        id: row.event_id,
        kind: "activity" as const,
        title: row.subject || "CRM activity",
        description: row.details,
        occurredAt: row.occurred_at,
        dueAt: row.due_at,
        badge: row.activity_type,
        completed: Boolean(row.completed_at),
      };
    });
    return events.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
  }, [deal?.account_name, timelineRows, stageById]);

  const nextAction = nextActionQuery.data ?? null;

  const saveDeal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!deal) return;
    const amount = Number(draft.amount);
    const currency = draft.currency.trim().toUpperCase();
    if (draft.title.trim().length < 2 || !draft.account_id || !Number.isFinite(amount) || amount < 0 || !/^[A-Z]{3}$/.test(currency)) {
      toast.error("Enter a valid deal name, account, amount and three-letter currency code.");
      return;
    }
    const patch: CrmDealUpdateInput = {
      id: deal.id,
      title: draft.title.trim(),
      account_id: draft.account_id,
      contact_id: draft.contact_id || null,
      description: draft.description.trim() || null,
      amount,
      currency,
      expected_close_date: draft.expected_close_date || null,
      ...(assignableMembers.length > 0 ? { owner_id: draft.owner_id } : {}),
    };
    try {
      await updateDeal.mutateAsync(patch);
      toast.success("Deal updated");
      setEditOpen(false);
    } catch (error) {
      toast.error("Deal could not be updated", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  const changeStage = async (stageId: string) => {
    if (!deal) return;
    const target = stages.find((stage) => stage.id === stageId);
    if (!target || target.id === deal.stage_id) return;
    if (stageRequirementsQuery.isLoading || stageRequirementsQuery.isError) {
      toast.error("Stage requirements are not available yet", { description: "Reload the deal and try again." });
      return;
    }
    const requirements = requirementsByStage.get(stageId) ?? null;
    const requiresConfirmation = target.is_lost
      || (requirements?.required_fields.length ?? 0) > 0
      || (requirements?.checklist_items.length ?? 0) > 0;
    if (requiresConfirmation) {
      setPendingTransition({ deal, stage: target, requirements });
      return;
    }
    try {
      await moveDeal.mutateAsync({ dealId: deal.id, stageId });
      toast.success("Deal stage updated");
    } catch (error) {
      toast.error("Deal stage could not be updated", { description: error instanceof Error ? error.message : "Try again." });
    }
  };

  const confirmStageTransition = async (reason: string, completedChecklistKeys: string[]) => {
    if (!pendingTransition) return;
    const missingFields = getMissingStageRequiredFields(pendingTransition.deal, pendingTransition.requirements?.required_fields ?? []);
    if (missingFields.length > 0) {
      toast.error("Complete the required deal fields first", { description: missingFields.join(", ") });
      return;
    }
    try {
      await moveDeal.mutateAsync({
        dealId: pendingTransition.deal.id,
        stageId: pendingTransition.stage.id,
        reason: reason || undefined,
        completedChecklistKeys,
      });
      toast.success("Deal stage updated");
      setPendingTransition(null);
    } catch (error) {
      toast.error("Deal stage could not be updated", { description: error instanceof Error ? error.message : "Complete the stage requirements and try again." });
    }
  };

  const chooseStage = (stageId: string) => {
    if (!canManage || stageId === deal?.stage_id) return;
    void changeStage(stageId);
  };

  const submitActivity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!deal || !user) return;
    const subject = activityDraft.subject.trim();
    if (!subject) {
      toast.error("Enter an activity title.");
      return;
    }
    try {
      await createActivity.mutateAsync({
        deal_id: deal.id,
        lead_id: null,
        customer_id: deal.account_id,
        contact_id: deal.contact_id,
        assigned_user_id: user.id,
        activity_type: activityDraft.activity_type,
        subject,
        details: activityDraft.details.trim() || null,
        due_at: activityDraft.due_at ? new Date(activityDraft.due_at).toISOString() : null,
        completed_at: null,
      });
      toast.success("Activity added to deal timeline");
      setActivityOpen(false);
      setActivityDraft({ activity_type: "Call", subject: "", details: "", due_at: "" });
    } catch (error) {
      toast.error("Activity could not be saved", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  if (detailQuery.isLoading) return <div className="flex items-center gap-2 p-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading deal…</div>;
  if (detailQuery.isError || !deal) return <div className="p-6"><Link to="/app/crm/deals" className="text-sm text-primary hover:underline">Back to deals</Link><p className="mt-4 text-sm text-muted-foreground">This deal could not be found or is not available to your account.</p></div>;

  const stage = stageById.get(deal.stage_id);

  return (
    <div>
      <PageHeader title={deal.title} description={`${deal.account_name ?? "Customer account"} · ${money(Number(deal.amount), deal.currency)}`} actions={
        <div className="flex flex-wrap gap-2">
          {canLogActivity && <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><Plus data-icon="inline-start" />Log activity</Button>}
          {canManage && <Button size="sm" onClick={() => setEditOpen(true)}><Pencil data-icon="inline-start" />Edit deal</Button>}
        </div>
      } />
      <CrmNavigation />
      <main className="flex flex-col gap-5 p-6">
        <Button asChild variant="ghost" size="sm" className="w-fit px-0"><Link to="/app/crm/deals"><ArrowLeft data-icon="inline-start" />Back to deals</Link></Button>

        <Tabs defaultValue="overview" className="space-y-4">
          <TabsList className="flex-wrap">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="activities">Activities ({timelineRows.filter((r) => r.event_type === "activity").length})</TabsTrigger>
            <TabsTrigger value="timeline">Timeline ({timelineItems.length})</TabsTrigger>
            <TabsTrigger value="notes">Notes</TabsTrigger>
            <TabsTrigger value="emails">Emails</TabsTrigger>
            <TabsTrigger value="related">Related</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="space-y-4">
            <section className="grid gap-4 lg:grid-cols-3">
              <Card>
                <CardHeader><CardTitle className="text-base">Deal information</CardTitle></CardHeader>
                <CardContent className="grid gap-3 text-sm">
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Amount</span><span className="font-semibold tabular-nums">{money(Number(deal.amount), deal.currency)}</span></div>
                  <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Stage</span><Badge variant={stage?.is_won ? "default" : stage?.is_lost ? "destructive" : "secondary"}>{stage?.name ?? "Unknown stage"}</Badge></div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Probability</span><span>{Number(stage?.probability ?? 0)}%</span></div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Pipeline</span><span>{pipelineName}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Expected close</span><span>{deal.expected_close_date ? dateLabel(deal.expected_close_date) : "Not set"}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Owner</span><span>{deal.owner_id === user?.id ? "Me" : memberNames.get(deal.owner_id) ?? "Team member"}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-muted-foreground">Created</span><span>{dateLabel(deal.created_at)}</span></div>
                  {deal.description && <div className="border-t pt-3"><p className="text-xs text-muted-foreground">Description / context</p><p className="mt-1 whitespace-pre-wrap text-sm">{deal.description}</p></div>}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle className="text-base">Next action</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  {nextActionQuery.isLoading ? <p className="text-sm text-muted-foreground">Checking open activities…</p>
                    : nextActionQuery.isError ? <p role="alert" className="text-sm text-destructive">The next action could not be loaded.</p>
                      : nextAction ? (
                        <div className="rounded-md border border-border bg-muted/30 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2"><CalendarClock className="h-4 w-4 shrink-0 text-primary" /><span className="truncate text-sm font-medium">{nextAction.subject}</span></div>
                              <p className="mt-1 text-xs text-muted-foreground">Due {dateLabel(nextAction.due_at)}</p>
                              <Badge variant="secondary" className="mt-1.5 text-[10px]">{nextAction.activity_type}</Badge>
                            </div>
                            {canManage && (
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
                      ) : <p className="text-sm text-muted-foreground">No open activity with a due date has been recorded for this deal.</p>}
                  {canLogActivity && <Button className="w-full" size="sm" variant="outline" onClick={() => setActivityOpen(true)}>Add next activity</Button>}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle className="text-base">Related records</CardTitle></CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <Link to={`/app/crm/accounts/${deal.account_id}`} className="flex items-start gap-2 text-sm text-primary hover:underline"><Building2 className="mt-0.5 h-4 w-4" /><span>{deal.account_name ?? "Customer account"}<span className="block text-xs text-muted-foreground">Account</span></span></Link>
                  {deal.contact_id && <Link to={`/app/crm/contacts/${deal.contact_id}`} className="flex items-start gap-2 text-sm text-primary hover:underline"><ContactRound className="mt-0.5 h-4 w-4" /><span>{deal.contact_name ?? "Primary contact"}<span className="block text-xs text-muted-foreground">Contact</span></span></Link>}
                  <p className="flex items-center gap-2 text-sm"><UserRound className="h-4 w-4 text-muted-foreground" />{memberNames.get(deal.owner_id) ?? (deal.owner_id === user?.id ? "Me" : "Deal owner")}</p>
                  <div className="mt-1 space-y-1.5 border-t pt-3 text-xs">
                    <div className="flex justify-between"><span className="text-muted-foreground">Open activities</span><Badge variant="secondary">{timelineRows.filter((r) => r.event_type === "activity" && !r.completed_at).length}</Badge></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Stage changes</span><Badge variant="outline">{timelineRows.filter((r) => r.event_type === "stage_change").length}</Badge></div>
                  </div>
                </CardContent>
              </Card>
            </section>

            <CrmApprovalPanel record={{ entityType: "deal", entityId: deal.id }} canRequest={canManage && !stage?.is_won && !stage?.is_lost} />

            {canManage && <Card><CardHeader><CardTitle className="text-base">Update deal stage</CardTitle></CardHeader><CardContent className="flex flex-col gap-2 sm:flex-row sm:items-center"><Select value={deal.stage_id} onValueChange={chooseStage} disabled={moveDeal.isPending}><SelectTrigger className="sm:max-w-xs"><SelectValue placeholder="Choose a stage" /></SelectTrigger><SelectContent>{stages.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}{item.is_won ? " · Won" : item.is_lost ? " · Lost" : ""}</SelectItem>)}</SelectContent></Select><span className="text-xs text-muted-foreground">Some stages require deal information or checklist confirmation. Closed Lost requires a reason.</span></CardContent></Card>}
          </TabsContent>

          <TabsContent value="activities">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">Deal activities</CardTitle>
                {canLogActivity && <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Log activity</Button>}
              </CardHeader>
              <CardContent className="divide-y divide-border">
                {timelineRows.filter((r) => r.event_type === "activity").length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">No activities recorded for this deal yet.</p>
                ) : timelineRows.filter((r) => r.event_type === "activity").map((a) => (
                  <div key={a.event_id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">{a.subject}</p>
                      <p className="text-xs text-muted-foreground">{a.activity_type} · {dateLabel(a.due_at ?? a.occurred_at)}</p>
                    </div>
                    <Badge variant={a.completed_at ? "outline" : "secondary"}>{a.completed_at ? "Completed" : "Open"}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="timeline">
            <Card>
              <CardHeader><div className="flex items-center justify-between gap-3"><div><CardTitle className="text-base">Deal timeline</CardTitle><p className="mt-1 text-sm text-muted-foreground">Activities and stage changes, combined in chronological order.</p></div><Badge variant="outline">Loaded {timelineItems.length} events</Badge></div></CardHeader>
              <CardContent>
                {timelineQuery.isError && <p role="alert" className="mb-3 text-sm text-destructive">The deal timeline could not be loaded. Confirm the Phase 2 database migration is applied.</p>}
                {timelineQuery.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading deal timeline</div>
                  : <CrmTimeline items={timelineItems} emptyMessage="No activities or stage changes have been recorded for this deal yet." />}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="notes"><CrmNotesPanel link={{ dealId: deal.id }} canWrite={canLogActivity} /></TabsContent>

          <TabsContent value="emails">
            <Card>
              <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
                <Mail className="h-8 w-8 text-muted-foreground/60" />
                <h3 className="text-sm font-semibold">Email integration not configured</h3>
                <p className="max-w-md text-xs text-muted-foreground">Connect an email provider (SMTP, Gmail, or Microsoft 365) in CRM Setup Centre → Channels to send and sync email threads directly on this deal.</p>
                <Button asChild variant="outline" size="sm" className="mt-2"><Link to="/app/crm/setup?section=channels">Configure Channels</Link></Button>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="related">
            <Card>
              <CardHeader><CardTitle className="text-base">Related records</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <Link to={`/app/crm/accounts/${deal.account_id}`} className="flex items-center justify-between rounded-md border p-3 hover:bg-muted/40">
                  <span className="flex items-center gap-2 font-medium"><Building2 className="h-4 w-4 text-primary" /> {deal.account_name ?? "Customer account"}</span>
                  <Badge variant="outline">Account</Badge>
                </Link>
                {deal.contact_id && (
                  <Link to={`/app/crm/contacts/${deal.contact_id}`} className="flex items-center justify-between rounded-md border p-3 hover:bg-muted/40">
                    <span className="flex items-center gap-2 font-medium"><ContactRound className="h-4 w-4 text-primary" /> {deal.contact_name ?? "Primary contact"}</span>
                    <Badge variant="outline">Contact</Badge>
                  </Link>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="documents"><CrmAttachmentsPanel link={{ dealId: deal.id }} canWrite={canLogActivity} /></TabsContent>
        </Tabs>
      </main>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>Edit deal</DialogTitle><DialogDescription>Update the opportunity and its customer relationships. Stage changes are handled separately so the reason is recorded.</DialogDescription></DialogHeader>
          <form className="flex flex-col gap-4" onSubmit={(event) => void saveDeal(event)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="crm-deal-detail-title">Deal name</Label><Input id="crm-deal-detail-title" required minLength={2} maxLength={180} value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} /></div>
              <div className="flex flex-col gap-2"><Label>Customer account</Label><CrmAsyncRecordSelect recordType="customer" value={draft.account_id} onValueChange={(value) => setDraft((current) => ({ ...current, account_id: value, contact_id: "" }))} placeholder="Search customer accounts" /></div>
              <div className="flex flex-col gap-2"><Label>Related contact</Label><CrmAsyncRecordSelect recordType="contact" value={draft.contact_id} onValueChange={(value) => setDraft((current) => ({ ...current, contact_id: value }))} customerId={draft.account_id} disabled={!draft.account_id} placeholder="Search this account's contacts" /></div>
              <div className="flex flex-col gap-2"><Label htmlFor="crm-deal-detail-amount">Deal amount</Label><Input id="crm-deal-detail-amount" type="number" min="0" step="0.01" required value={draft.amount} onChange={(event) => setDraft((current) => ({ ...current, amount: event.target.value }))} /></div>
              <div className="flex flex-col gap-2"><Label htmlFor="crm-deal-detail-currency">Currency</Label><Input id="crm-deal-detail-currency" required minLength={3} maxLength={3} value={draft.currency} onChange={(event) => setDraft((current) => ({ ...current, currency: event.target.value.toUpperCase().slice(0, 3) }))} /></div>
              <div className="flex flex-col gap-2"><Label htmlFor="crm-deal-detail-close">Expected close date</Label><Input id="crm-deal-detail-close" type="date" value={draft.expected_close_date} onChange={(event) => setDraft((current) => ({ ...current, expected_close_date: event.target.value }))} /></div>
              <div className="flex flex-col gap-2"><Label>Deal owner</Label>{assignableMembers.length > 0 ? <Select value={draft.owner_id} onValueChange={(value) => setDraft((current) => ({ ...current, owner_id: value }))}><SelectTrigger aria-label="Deal owner"><SelectValue placeholder="Choose deal owner" /></SelectTrigger><SelectContent>{assignableMembers.map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>)}{draft.owner_id && !assignableMembers.some((member) => member.user_id === draft.owner_id) && <SelectItem value={draft.owner_id}>{memberNames.get(draft.owner_id) ?? "Current owner"}</SelectItem>}</SelectContent></Select> : <Input value={draft.owner_id === user?.id ? "Me" : memberNames.get(draft.owner_id) ?? "Deal owner"} readOnly aria-label="Deal owner" />}</div>
              <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="crm-deal-detail-description">Description / next step</Label><Textarea id="crm-deal-detail-description" rows={4} maxLength={5000} value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} /></div>
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button><Button type="submit" disabled={updateDeal.isPending}>{updateDeal.isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}Save deal</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={activityOpen} onOpenChange={setActivityOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Log deal activity</DialogTitle><DialogDescription>This entry will be linked to the deal and its customer account.</DialogDescription></DialogHeader>
          <form className="flex flex-col gap-4" onSubmit={(event) => void submitActivity(event)}>
            <div className="flex flex-col gap-2"><Label>Activity type</Label><Select value={activityDraft.activity_type} onValueChange={(value) => setActivityDraft((current) => ({ ...current, activity_type: value as CrmActivityType }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{ACTIVITY_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent></Select></div>
            <div className="flex flex-col gap-2"><Label htmlFor="crm-deal-activity-title">Title</Label><Input id="crm-deal-activity-title" required maxLength={200} value={activityDraft.subject} onChange={(event) => setActivityDraft((current) => ({ ...current, subject: event.target.value }))} placeholder="e.g. Send revised proposal" /></div>
            <div className="flex flex-col gap-2"><Label htmlFor="crm-deal-activity-due">Due date and time</Label><Input id="crm-deal-activity-due" type="datetime-local" value={activityDraft.due_at} onChange={(event) => setActivityDraft((current) => ({ ...current, due_at: event.target.value }))} /></div>
            <div className="flex flex-col gap-2"><Label htmlFor="crm-deal-activity-details">Details</Label><Textarea id="crm-deal-activity-details" maxLength={10000} rows={4} value={activityDraft.details} onChange={(event) => setActivityDraft((current) => ({ ...current, details: event.target.value }))} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setActivityOpen(false)}>Cancel</Button><Button type="submit" disabled={createActivity.isPending || !activityDraft.subject.trim()}>{createActivity.isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}Save activity</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <CrmStageTransitionDialog
        pending={pendingTransition}
        isPending={moveDeal.isPending}
        onOpenChange={(open) => { if (!open && !moveDeal.isPending) setPendingTransition(null); }}
        onEditDeal={() => { setPendingTransition(null); setEditOpen(true); }}
        onConfirm={(reason, keys) => void confirmStageTransition(reason, keys)}
      />
    </div>
  );
}
