import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRight, Loader2, Pencil, Plus, Trophy, X } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { CrmRecordMoreMenu } from "@/components/crm/CrmRecordMoreMenu";
import { CrmCustomFieldsCard } from "@/components/crm/CrmCustomFieldFacts";
import { customFieldsSaveError, useCrmCustomFieldsForm } from "@/hooks/useCrmCustomFieldsForm";
import { CrmDetailsCard, CrmLongText, CrmRecordLayout, CrmRelatedCard, PanelPill } from "@/components/crm/CrmRecordLayout";
import { CrmAsyncRecordSelect } from "@/components/crm/CrmAsyncRecordSelect";
import { CrmTimeline, type CrmTimelineItem } from "@/components/crm/CrmTimeline";
import { CrmStageTransitionDialog } from "@/components/crm/CrmStageTransitionDialog";
import { CrmApprovalPanel } from "@/components/crm/CrmApprovalPanel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { useCreateCrmActivity } from "@/hooks/useCrm";
import { useCrmDealDetail, useCrmDealNextAction, useCrmDealTimeline } from "@/hooks/useCrmRecordDetails";
import { useCrmPipelineStages, useCrmPipelines, useMoveCrmDealStage, useUpdateCrmDeal, useCrmPipelineStageRequirements, type CrmDealUpdateInput } from "@/hooks/useCrmDeals";
import type { CrmActivityType, CrmDealSearchRow, CrmDealTimelineRow, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import type { CrmPipelineStageRequirement } from "@/lib/crm/pipelineExperience";
import { getMissingStageRequiredFields } from "@/lib/crm/pipelineExperience";
import { PanelSteps, type PanelStep } from "@/components/shared/PanelSteps";
import { formatCurrency } from "@/lib/format";
import { dayCount, fullDay } from "@/lib/crm/when";
import type { TeamMember } from "@/lib/tenantAdmin";

const EMPTY_MEMBERS: TeamMember[] = [];
const ACTIVITY_TYPES: CrmActivityType[] = ["Call", "Email", "Meeting", "Note", "Task"];

/** Days spent in each stage, from the deal's own moves. The current stage counts up to now. */
function daysPerStage(rows: CrmDealTimelineRow[]): Map<string, number> {
  const moves = rows.filter((row) => row.event_type === "stage_change" && row.to_stage_id)
    .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime());
  const time = new Map<string, number>();
  moves.forEach((move, index) => {
    const until = moves[index + 1] ? new Date(moves[index + 1].occurred_at).getTime() : Date.now();
    time.set(move.to_stage_id!, (time.get(move.to_stage_id!) ?? 0) + until - new Date(move.occurred_at).getTime());
  });
  return new Map([...time].map(([id, spent]) => [id, Math.floor(spent / 86_400_000)]));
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
  const { markDone, isSaving } = useMarkActivityDone();
  const [editOpen, setEditOpen] = useState(false);
  const customFields = useCrmCustomFieldsForm({ moduleKey: "deals", open: editOpen, recordId: id });
  const [customFieldsError, setCustomFieldsError] = useState<string | null>(null);
  useEffect(() => { if (editOpen) setCustomFieldsError(null); }, [editOpen]);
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
            title: "Deal added",
            description: toName
              ? `Started in ${toName}${deal?.account_name ? ` for ${deal.account_name}` : ""}`
              : deal?.account_name ? `For ${deal.account_name}` : row.change_reason,
            occurredAt: row.occurred_at,
          };
        }

        const fromName = stageById.get(row.from_stage_id)?.name ?? "Previous stage";
        return {
          id: row.event_id,
          kind: "stage_change" as const,
          title: `Moved from ${fromName} to ${toName ?? "a new stage"}`,
          description: [
            row.change_reason,
            row.transition_checklist?.length ? "Checklist completed: " + row.transition_checklist.map((item) => item.label).join(", ") : null,
          ].filter(Boolean).join(" · ") || null,
          occurredAt: row.occurred_at,
        };
      }
      return {
        id: row.event_id,
        kind: "activity" as const,
        title: row.subject || "Activity",
        description: row.details,
        occurredAt: row.occurred_at,
        dueAt: row.due_at,
        badge: row.activity_type,
        completed: Boolean(row.completed_at),
      };
    });
    return events.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
  }, [deal?.account_name, timelineRows, stageById]);

  const saveDeal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!deal) return;
    const amount = Number(draft.amount);
    const currency = draft.currency.trim().toUpperCase();
    if (draft.title.trim().length < 2 || !draft.account_id || !Number.isFinite(amount) || amount < 0 || !/^[A-Z]{3}$/.test(currency)) {
      toast.error("Enter a valid deal name, account, amount and three-letter currency code.");
      return;
    }
    const customProblem = customFields.validate();
    setCustomFieldsError(customProblem);
    if (customProblem) return;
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
      try {
        await customFields.save(deal.id);
      } catch (error) {
        setCustomFieldsError(customFieldsSaveError("deal", error));
        return;
      }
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
      toast.success("Activity saved");
      setActivityOpen(false);
      setActivityDraft({ activity_type: "Call", subject: "", details: "", due_at: "" });
    } catch (error) {
      toast.error("Activity could not be saved", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  if (detailQuery.isLoading) return <div className="flex items-center gap-2 p-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading deal…</div>;
  if (detailQuery.isError || !deal) return <div className="p-6"><Link to="/app/crm/deals" className="text-sm text-primary hover:underline">Back to deals</Link><p className="mt-4 text-sm text-muted-foreground">This deal could not be found or is not available to your account.</p></div>;

  const stage = stageById.get(deal.stage_id);
  const closed = Boolean(stage?.is_won || stage?.is_lost);
  const openStages = stages.filter((item) => !item.is_won && !item.is_lost);
  const stageIndex = openStages.findIndex((item) => item.id === deal.stage_id);
  const nextStage = stageIndex >= 0 ? openStages[stageIndex + 1] : undefined;
  const timeIn = daysPerStage(timelineRows);
  const steps: PanelStep[] = [
    ...openStages.map((item, index): PanelStep => {
      const now = item.id === deal.stage_id;
      const days = timeIn.get(item.id);
      return {
        label: item.name,
        state: now ? "now" : stage?.is_won || (closed ? days !== undefined : index < stageIndex) ? "done" : "todo",
        hint: days === undefined ? null : now ? `${dayCount(days)} so far` : dayCount(days),
        onChoose: canManage && !now ? () => chooseStage(item.id) : undefined,
      };
    }),
    { label: closed ? stage!.name : "Won or lost", state: stage?.is_won ? "done" : stage?.is_lost ? "bad" : "todo", hint: closed ? null : "Not yet" },
  ];

  return (
    <>
      <CrmRecordLayout
        backTo="/app/crm/deals"
        backLabel="Deals"
        title={deal.title}
        amount={formatCurrency(Number(deal.amount), deal.currency, Number(deal.amount) % 1 ? 2 : 0)}
        pills={<PanelPill>{closed ? stage?.name : `${Number(stage?.probability ?? 0)}% likely`}</PanelPill>}
        line={<span>{deal.account_name ?? "Customer"} · {deal.expected_close_date ? `should close on ${fullDay(deal.expected_close_date.slice(0, 10))}` : "no close date set"}</span>}
        actions={<>
          {canLogActivity && <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><Plus data-icon="inline-start" />Log activity</Button>}
          {canManage && <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}><Pencil data-icon="inline-start" />Edit deal</Button>}
          <CrmRecordMoreMenu moduleKey="deals" id={deal.id} name={deal.title} />
        </>}
        next={closed && !nextActionQuery.data ? undefined : {
          activity: nextActionQuery.data ?? null, isLoading: nextActionQuery.isLoading, isError: nextActionQuery.isError, isSaving,
          onComplete: canManage ? markDone : undefined,
          plan: canLogActivity ? { onClick: () => setActivityOpen(true) } : undefined,
          emptyMessage: "Nothing planned. Add the next step to keep this deal moving.",
        }}
        steps={stages.length > 0 && <PanelSteps label="Deal stage" steps={steps} disabled={moveDeal.isPending} />}
        below={canManage && stages.length > 0 && (
          <div role="group" aria-label="Move this deal" className="flex flex-wrap items-center gap-2">
            {nextStage && <Button size="sm" disabled={moveDeal.isPending} onClick={() => chooseStage(nextStage.id)}>Move to {nextStage.name}<ArrowRight className="ml-1.5 h-4 w-4" /></Button>}
            {stages.filter((item) => (item.is_won || item.is_lost) && item.id !== deal.stage_id).map((item) => (
              <Button key={item.id} size="sm" variant="outline" disabled={moveDeal.isPending} onClick={() => chooseStage(item.id)} className={item.is_won ? "border-success/40 text-success hover:bg-success/10 hover:text-success" : "border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"}>
                {item.is_won ? <Trophy className="mr-1.5 h-4 w-4" /> : <X className="mr-1.5 h-4 w-4" />}Mark as {item.name}
              </Button>
            ))}
            <p className="text-xs text-muted-foreground">{closed ? "Pick a stage above to open this deal again." : "Or pick any stage above."}</p>
          </div>
        )}
        link={{ dealId: deal.id }}
        canWrite={canLogActivity}
        history={{ content: <>
              {timelineQuery.isError && <p role="alert" className="mb-3 text-sm text-destructive">This deal’s activity couldn’t be loaded. Refresh the page to try again.</p>}
              {timelineQuery.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading activity</div>
                : !(timelineQuery.isError && timelineItems.length === 0) && <CrmTimeline items={timelineItems} emptyMessage="No activities or stage changes yet." />}
            </> }}
      >
        <CrmRelatedCard
          title="People"
          emptyMessage="Nobody linked yet."
          items={[
            ...(deal.contact_id ? [{ id: deal.contact_id, to: `/app/crm/contacts/${deal.contact_id}`, title: deal.contact_name ?? "Contact", note: "Contact", avatar: true }] : []),
            { id: deal.account_id, to: `/app/crm/accounts/${deal.account_id}`, title: deal.account_name ?? "Customer", note: "Company", avatar: true },
          ]}
        />
        <CrmDetailsCard
          title="Details"
          facts={[
            { label: "Looked after by", value: deal.owner_id === user?.id ? "Me" : memberNames.get(deal.owner_id) ?? "Team member" },
            { label: "Pipeline", value: pipelineName },
            { label: "Added", value: fullDay(deal.created_at) },
          ]}
        >
          {deal.description && <CrmLongText label="About this deal">{deal.description}</CrmLongText>}
        </CrmDetailsCard>
        <CrmCustomFieldsCard moduleKey="deals" recordId={deal.id} />
        <CrmApprovalPanel record={{ entityType: "deal", entityId: deal.id }} canRequest={canManage && !stage?.is_won && !stage?.is_lost} />
      </CrmRecordLayout>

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
            {customFields.section}
            {customFieldsError && <p role="alert" className="text-sm text-destructive">{customFieldsError}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button><Button type="submit" disabled={updateDeal.isPending || customFields.isBusy}>{updateDeal.isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}Save deal</Button></DialogFooter>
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
    </>
  );
}
