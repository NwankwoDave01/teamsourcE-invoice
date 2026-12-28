import { leadStage } from "@/lib/crm/look";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  Clock,
  GitBranch,
  History,
  Mail,
  Plus,
  Save,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  XCircle,
  Zap,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import {
  useCrmAssignmentRules,
  useCrmScoringRules,
  useCrmWorkflowRuns,
  useCrmWorkflows,
} from "@/hooks/useCrmEnterprise";
import { supabase } from "@/integrations/supabase/client";
import type {
  CrmAssignmentRule,
  CrmScoringRule,
  CrmWorkflow,
} from "@/integrations/supabase/appSchema";
import type { Json } from "@/integrations/supabase/types";
import { toast } from "sonner";

type ConditionDraft = { field: string; operator: "equals" | "not_equals" | "contains" | "is_not_empty" | "is_empty" | "gt" | "lt"; value: string };
type ActionDraft = { type: "create_task" | "assign_owner" | "notify_owner" | "update_status"; subject: string; value?: string; user_id?: string };

const TRIGGER_LABELS: Record<CrmWorkflow["trigger_event"], string> = {
  lead_created: "When a new lead is created",
  lead_status_changed: "When lead status changes",
  lead_updated: "When a lead is updated",
  contact_created: "When a new contact is created",
  deal_created: "When a new deal is created",
  deal_stage_changed: "When deal stage changes",
};

const WORKFLOW_FIELDS_BY_TRIGGER: Record<CrmWorkflow["trigger_event"], string[]> = {
  lead_created: ["source", "status", "email", "business_name", "full_name", "tin"],
  lead_status_changed: ["source", "status", "email", "business_name", "full_name", "tin"],
  lead_updated: ["source", "status", "email", "business_name", "full_name", "tin"],
  contact_created: ["full_name", "email", "phone", "job_title", "department"],
  deal_created: ["title", "amount", "currency", "stage_name", "expected_close_date"],
  deal_stage_changed: ["title", "amount", "currency", "stage_name", "expected_close_date"],
};
const ASSIGNMENT_FIELDS: Record<CrmAssignmentRule["module_key"], string[]> = {
  leads: ["source", "status", "business_name", "full_name", "email", "phone", "tin"],
  contacts: ["job_title", "department", "full_name", "email", "phone"],
  deals: ["stage_name", "currency", "amount", "title"],
};
const SCORING_FIELDS = ["email", "phone", "tin", "business_name", "source", "status"];

function parseCondition(raw: Json): ConditionDraft {
  if (Array.isArray(raw) && raw.length > 0 && raw[0] && typeof raw[0] === "object") {
    const first = raw[0] as Record<string, unknown>;
    const validOps: ConditionDraft["operator"][] = ["equals", "not_equals", "contains", "is_not_empty", "is_empty", "gt", "lt"];
    const op = validOps.includes(first.operator as ConditionDraft["operator"])
      ? (first.operator as ConditionDraft["operator"])
      : "equals";
    return {
      field: String(first.field ?? "source"),
      operator: op,
      value: String(first.value ?? ""),
    };
  }
  return { field: "source", operator: "equals", value: "" };
}

function parseBranchAction(raw: Json, branch: "yes" | "no", fallback: ActionDraft): ActionDraft {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const list = obj[branch];
  if (Array.isArray(list) && list.length > 0 && list[0] && typeof list[0] === "object") {
    const first = list[0] as Record<string, unknown>;
    const type = String(first.type ?? fallback.type) as ActionDraft["type"];
    return {
      type: ["create_task", "assign_owner", "notify_owner", "update_status"].includes(type) ? type : fallback.type,
      subject: String(first.subject ?? first.message ?? fallback.subject),
      value: first.value ? String(first.value) : undefined,
      user_id: first.user_id ? String(first.user_id) : undefined,
    };
  }
  return fallback;
}

const AUTOMATION_TABS = ["workflows", "assignment", "scoring", "history"];

function MigrationPendingBanner({ label }: { label: string }) {
  return (
    <Card className="flex items-start gap-3 border-amber-300/60 bg-amber-50/70 p-4 text-sm text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-100">
      <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <p>{label} can’t be used yet. Ask your administrator to finish the CRM update.</p>
    </Card>
  );
}

export default function CrmAutomation() {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  const accessQuery = useCrmAccess();
  const canManage = Boolean(accessQuery.data?.canManageSettings);

  const workflowsQuery = useCrmWorkflows(true);
  const runsQuery = useCrmWorkflowRuns(true);
  const assignmentRulesQuery = useCrmAssignmentRules(true);
  const scoringRulesQuery = useCrmScoringRules(true);

  const membersQuery = useQuery({
    queryKey: ["crm-automation-members", companyId],
    enabled: Boolean(companyId && canManage),
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_list_members", { _company_id: companyId! });
      if (error) throw error;
      return (data ?? []) as Array<{ user_id: string; display_name: string | null; company_role: string | null }>;
    },
  });

  // Setup links straight to a tab, so the open tab lives in the address.
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const requestedTab = searchParams.get("tab");
  const tab = requestedTab && AUTOMATION_TABS.includes(requestedTab) ? requestedTab : "workflows";
  const setTab = (next: string) => setSearchParams({ tab: next }, { replace: true, state: location.state });
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [isCreatingWorkflow, setIsCreatingWorkflow] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ table: "crm_workflows" | "crm_assignment_rules" | "crm_scoring_rules"; id: string; label: string } | null>(null);

  // Workflow inspector draft state matching exact SQL columns
  const [wfName, setWfName] = useState("");
  const [wfDescription, setWfDescription] = useState("");
  const [wfTrigger, setWfTrigger] = useState<CrmWorkflow["trigger_event"]>("lead_created");
  const [wfActive, setWfActive] = useState(true);
  const [wfReentry, setWfReentry] = useState(false);
  const [wfNotifyOwner, setWfNotifyOwner] = useState(true);
  const [wfFollowupNoResponse, setWfFollowupNoResponse] = useState(false);
  const [wfFollowupDays, setWfFollowupDays] = useState(3);
  const [wfCondition, setWfCondition] = useState<ConditionDraft>({ field: "source", operator: "equals", value: "Website" });
  const [wfYesAction, setWfYesAction] = useState<ActionDraft>({ type: "create_task", subject: "Follow up with new lead" });
  const [wfNoAction, setWfNoAction] = useState<ActionDraft>({ type: "notify_owner", subject: "Notify assigned owner" });

  // Assignment rule draft
  const [arName, setArName] = useState("");
  const [arModule, setArModule] = useState<CrmAssignmentRule["module_key"]>("leads");
  const [arTargetUser, setArTargetUser] = useState("");
  const [arCondField, setArCondField] = useState("source");
  const [arCondValue, setArCondValue] = useState("");
  const [arPriority, setArPriority] = useState(100);

  // Scoring rule draft
  const [srName, setSrName] = useState("");
  const [srField, setSrField] = useState("source");
  const [srOperator, setSrOperator] = useState<CrmScoringRule["operator"]>("equals");
  const [srValue, setSrValue] = useState("");
  const [srDelta, setSrDelta] = useState(10);

  const workflows = useMemo(() => workflowsQuery.data?.rows ?? [], [workflowsQuery.data?.rows]);
  const selectedWorkflow = useMemo(
    () => (isCreatingWorkflow ? null : workflows.find((w) => w.id === selectedWorkflowId) ?? null),
    [isCreatingWorkflow, selectedWorkflowId, workflows],
  );

  useEffect(() => {
    if (selectedWorkflow) {
      setWfName(selectedWorkflow.name);
      setWfDescription(selectedWorkflow.description ?? "");
      setWfTrigger(selectedWorkflow.trigger_event);
      setWfActive(selectedWorkflow.is_active);
      setWfReentry(selectedWorkflow.allow_reentry);
      setWfNotifyOwner(selectedWorkflow.notify_owner);
      setWfFollowupNoResponse(selectedWorkflow.create_followup_if_no_response);
      setWfFollowupDays(selectedWorkflow.followup_delay_days ?? 3);
      setWfCondition(parseCondition(selectedWorkflow.conditions));
      setWfYesAction(parseBranchAction(selectedWorkflow.branch_actions, "yes", { type: "create_task", subject: "Create follow-up task" }));
      setWfNoAction(parseBranchAction(selectedWorkflow.branch_actions, "no", { type: "notify_owner", subject: "Notify owner" }));
    }
  }, [selectedWorkflow]);

  const startNewWorkflow = () => {
    setSelectedWorkflowId(null);
    setIsCreatingWorkflow(true);
    setWfName("");
    setWfDescription("");
    setWfTrigger("lead_created");
    setWfActive(true);
    setWfReentry(false);
    setWfNotifyOwner(true);
    setWfFollowupNoResponse(true);
    setWfFollowupDays(3);
    setWfCondition({ field: "source", operator: "equals", value: "Website" });
    setWfYesAction({ type: "create_task", subject: "Follow up on website lead" });
    setWfNoAction({ type: "notify_owner", subject: "Lead routed for review" });
  };

  const serializeAction = (action: ActionDraft) => {
    if (action.type === "notify_owner") return { type: "notify_owner", message: action.subject.trim() || "Workflow notification" };
    if (action.type === "assign_owner") return { type: "assign_owner", user_id: action.user_id || null };
    if (action.type === "update_status") return { type: "update_status", value: action.value || "Contacted" };
    return { type: "create_task", subject: action.subject.trim() || "Follow up task" };
  };

  const saveWorkflow = useMutation({
    mutationFn: async () => {
      if (!companyId || !user) throw new Error("Authentication required.");
      if (wfName.trim().length < 2) throw new Error("Workflow name must be at least 2 characters.");
      const yesSerialized = serializeAction(wfYesAction);
      const noSerialized = serializeAction(wfNoAction);
      const basePayload = {
        name: wfName.trim(),
        description: wfDescription.trim() || null,
        trigger_event: wfTrigger,
        conditions: (wfCondition.operator === "is_empty" || wfCondition.operator === "is_not_empty" || wfCondition.value.trim())
          ? ([{ field: wfCondition.field, operator: wfCondition.operator, value: wfCondition.value.trim() }] as unknown as Json)
          : ([] as unknown as Json),
        actions: [yesSerialized] as unknown as Json,
        branch_actions: { yes: [yesSerialized], no: [noSerialized] } as unknown as Json,
        is_active: wfActive,
        allow_reentry: wfReentry,
        notify_owner: wfNotifyOwner,
        create_followup_if_no_response: wfFollowupNoResponse,
        followup_delay_days: Math.max(1, Math.min(90, Number(wfFollowupDays) || 3)),
      };
      if (selectedWorkflow) {
        const { error } = await supabase
          .from("crm_workflows")
          .update(basePayload)
          .eq("company_id", companyId)
          .eq("id", selectedWorkflow.id);
        if (error) throw error;
        return selectedWorkflow.id;
      }
      const { data, error } = await supabase
        .from("crm_workflows")
        .insert({ ...basePayload, company_id: companyId, created_by: user.id })
        .select("id")
        .single();
      if (error) throw error;
      return data.id;
    },
    onSuccess: async (id) => {
      toast.success("Workflow saved.");
      setIsCreatingWorkflow(false);
      setSelectedWorkflowId(id);
      await qc.invalidateQueries({ queryKey: ["crm-workflows", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save workflow."),
  });

  const toggleWorkflowActive = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.from("crm_workflows").update({ is_active: active }).eq("company_id", companyId).eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["crm-workflows", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not update workflow."),
  });

  const createAssignmentRule = useMutation({
    mutationFn: async () => {
      if (!companyId || !user) throw new Error("Authentication required.");
      if (arName.trim().length < 2) throw new Error("Rule name is required.");
      if (!arTargetUser) throw new Error("Choose an active member to assign records to.");
      const conditions = arCondValue.trim()
        ? ([{ field: arCondField, operator: "equals", value: arCondValue.trim() }] as unknown as Json)
        : ([] as unknown as Json);
      const { error } = await supabase.from("crm_assignment_rules").insert({
        company_id: companyId,
        name: arName.trim(),
        module_key: arModule,
        conditions,
        assign_to_user_id: arTargetUser,
        priority: Number(arPriority) || 100,
        is_active: true,
        created_by: user.id,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setArName("");
      setArCondValue("");
      toast.success("Assignment rule created.");
      await qc.invalidateQueries({ queryKey: ["crm-assignment-rules", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not create assignment rule."),
  });

  const createScoringRule = useMutation({
    mutationFn: async () => {
      if (!companyId || !user) throw new Error("Authentication required.");
      if (srName.trim().length < 2) throw new Error("Rule name is required.");
      const { error } = await supabase.from("crm_scoring_rules").insert({
        company_id: companyId,
        name: srName.trim(),
        field_key: srField,
        operator: srOperator,
        match_value: srOperator === "is_not_empty" ? null : srValue.trim() || null,
        score_delta: Math.max(-100, Math.min(100, Number(srDelta) || 0)),
        is_active: true,
        created_by: user.id,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setSrName("");
      setSrValue("");
      toast.success("Scoring rule created.");
      await qc.invalidateQueries({ queryKey: ["crm-scoring-rules", companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not create scoring rule."),
  });

  const deleteItem = useMutation({
    mutationFn: async (target: { table: "crm_workflows" | "crm_assignment_rules" | "crm_scoring_rules"; id: string }) => {
      if (!companyId) throw new Error("No active company.");
      const { error } = await supabase.from(target.table).delete().eq("company_id", companyId).eq("id", target.id);
      if (error) throw error;
    },
    onSuccess: async (_, target) => {
      toast.success("Deleted.");
      if (target.table === "crm_workflows" && selectedWorkflowId === target.id) {
        setSelectedWorkflowId(null);
        setIsCreatingWorkflow(false);
      }
      setDeleteTarget(null);
      await qc.invalidateQueries({
        queryKey: [
          target.table === "crm_workflows"
            ? "crm-workflows"
            : target.table === "crm_assignment_rules"
              ? "crm-assignment-rules"
              : "crm-scoring-rules",
          companyId,
        ],
      });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not delete."),
  });

  const memberMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of membersQuery.data ?? []) map.set(m.user_id, m.display_name || m.user_id);
    return map;
  }, [membersQuery.data]);

  const showEditor = isCreatingWorkflow || Boolean(selectedWorkflow);

  const renderActionIcon = (type: ActionDraft["type"]) => {
    switch (type) {
      case "assign_owner":
        return <UserPlus className="h-4 w-4 text-violet-600" />;
      case "notify_owner":
        return <Bell className="h-4 w-4 text-amber-600" />;
      case "update_status":
        return <Mail className="h-4 w-4 text-primary" />;
      default:
        return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
    }
  };

  return (
    <div className="min-h-full">
      <PageHeader
        title="Automation"
        description="Let the CRM do repeat work: follow-ups, assigning records and scoring leads."
      />
      <CrmNavigation />

      <div className="space-y-5 p-6">
        {!canManage && (
          <Card className="flex items-center gap-3 border-border bg-muted/40 p-3 text-sm text-muted-foreground">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>You have read-only access to CRM automation. Only CRM administrators or company admins can create or modify rules.</span>
          </Card>
        )}

        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList className="relative max-w-full justify-start overflow-x-auto">
              <TabsTrigger value="workflows" className="gap-1.5">
                <GitBranch className="h-3.5 w-3.5" />
                Workflow Rules
              </TabsTrigger>
              <TabsTrigger value="assignment" className="gap-1.5">
                <Users className="h-3.5 w-3.5" />
                Assignment Rules
              </TabsTrigger>
              <TabsTrigger value="scoring" className="gap-1.5">
                <Sparkles className="h-3.5 w-3.5" />
                Scoring Rules
              </TabsTrigger>
              <TabsTrigger value="history" className="gap-1.5">
                <History className="h-3.5 w-3.5" />
                Run History
              </TabsTrigger>
            </TabsList>

            {tab === "workflows" && canManage && !workflowsQuery.data?.migrationPending && (
              <Button size="sm" onClick={startNewWorkflow}>
                <Plus className="mr-1.5 h-4 w-4" />
                New Workflow
              </Button>
            )}
          </div>

          {/* WORKFLOW RULES + VISUAL BUILDER */}
          <TabsContent value="workflows" className="space-y-4">
            {workflowsQuery.data?.migrationPending ? (
              <MigrationPendingBanner label="Workflow automation" />
            ) : showEditor ? (
              <Card className="overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/20 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <Button variant="ghost" size="sm" onClick={() => { setIsCreatingWorkflow(false); setSelectedWorkflowId(null); }}>
                      <ArrowLeft className="mr-1.5 h-4 w-4" />
                      Workflows
                    </Button>
                    <div className="h-4 w-px bg-border" />
                    <span className="text-sm font-semibold">{wfName || "Untitled workflow"}</span>
                    <Badge variant={wfActive ? "default" : "secondary"}>{wfActive ? "Active" : "Paused"}</Badge>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Switch checked={wfActive} disabled={!canManage} onCheckedChange={setWfActive} aria-label="Workflow active" />
                      <span>Active</span>
                    </div>
                    {selectedWorkflow && canManage && (
                      <Button variant="outline" size="sm" onClick={() => setDeleteTarget({ table: "crm_workflows", id: selectedWorkflow.id, label: selectedWorkflow.name })}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                    {canManage && (
                      <Button size="sm" disabled={saveWorkflow.isPending || wfName.trim().length < 2} onClick={() => saveWorkflow.mutate()}>
                        <Save className="mr-1.5 h-4 w-4" />
                        {saveWorkflow.isPending ? "Saving…" : "Save"}
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid lg:grid-cols-[minmax(0,1fr)_320px]">
                  <div className="relative flex flex-col items-center gap-0 bg-[radial-gradient(hsl(var(--border))_1px,transparent_1px)] p-6 [background-size:18px_18px] sm:p-10">
                    {/* Trigger Node */}
                    <div className="w-full max-w-sm rounded-xl border-2 border-primary/30 bg-card p-4 shadow-sm">
                      <div className="flex items-start gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <Zap className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1 space-y-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-primary">Trigger</span>
                          <p className="text-sm font-medium">{TRIGGER_LABELS[wfTrigger]}</p>
                          <Select
                            value={wfTrigger}
                            disabled={!canManage}
                            onValueChange={(v) => {
                              const next = v as CrmWorkflow["trigger_event"];
                              setWfTrigger(next);
                              if (!next.startsWith("lead_")) {
                                // Lead status only exists on leads; the database rejects it elsewhere.
                                const swap = (a: ActionDraft): ActionDraft => (a.type === "update_status" ? { ...a, type: "create_task" } : a);
                                setWfYesAction(swap);
                                setWfNoAction(swap);
                              }
                              const allowedFields = WORKFLOW_FIELDS_BY_TRIGGER[next];
                              if (!allowedFields.includes(wfCondition.field)) {
                                setWfCondition((c) => ({ ...c, field: allowedFields[0] }));
                              }
                            }}
                          >
                            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {Object.entries(TRIGGER_LABELS).map(([k, lbl]) => (
                                <SelectItem key={k} value={k}>{lbl}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>

                    <div className="h-8 w-px bg-border" />

                    {/* Condition Node */}
                    <div className="w-full max-w-sm rounded-xl border border-border bg-card p-4 shadow-sm">
                      <div className="flex items-start gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600">
                          <GitBranch className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1 space-y-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-sky-600">Condition</span>
                          <div className="grid grid-cols-3 gap-1.5">
                            <Select value={wfCondition.field} disabled={!canManage} onValueChange={(v) => setWfCondition((c) => ({ ...c, field: v }))}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {WORKFLOW_FIELDS_BY_TRIGGER[wfTrigger].map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            <Select value={wfCondition.operator} disabled={!canManage} onValueChange={(v) => setWfCondition((c) => ({ ...c, operator: v as ConditionDraft["operator"] }))}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="equals">equals</SelectItem>
                                <SelectItem value="not_equals">not equals</SelectItem>
                                <SelectItem value="contains">contains</SelectItem>
                                <SelectItem value="is_not_empty">is not empty</SelectItem>
                                <SelectItem value="is_empty">is empty</SelectItem>
                                <SelectItem value="gt">greater than</SelectItem>
                                <SelectItem value="lt">less than</SelectItem>
                              </SelectContent>
                            </Select>
                            <Input
                              className="h-8 text-xs"
                              placeholder="Value"
                              disabled={!canManage || wfCondition.operator === "is_empty" || wfCondition.operator === "is_not_empty"}
                              value={wfCondition.value}
                              onChange={(e) => setWfCondition((c) => ({ ...c, value: e.target.value }))}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="h-6 w-px bg-border" />
                    <div className="relative grid w-full max-w-2xl grid-cols-1 gap-6 sm:grid-cols-2">
                      <div className="pointer-events-none absolute left-1/4 right-1/4 top-0 hidden h-px bg-border sm:block" />

                      {/* YES Branch */}
                      <div className="flex flex-col items-center">
                        <div className="hidden h-5 w-px bg-border sm:block" />
                        <span className="mb-2 inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" /> Yes
                        </span>
                        <div className="w-full rounded-xl border border-emerald-200/80 bg-card p-4 shadow-sm dark:border-emerald-800/50">
                          <div className="flex items-start gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                              {renderActionIcon(wfYesAction.type)}
                            </div>
                            <div className="min-w-0 flex-1 space-y-2">
                              <Select value={wfYesAction.type} disabled={!canManage} onValueChange={(v) => setWfYesAction((a) => ({ ...a, type: v as ActionDraft["type"] }))}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="create_task">Create follow-up task</SelectItem>
                                  <SelectItem value="notify_owner">Notify owner</SelectItem>
                                  <SelectItem value="assign_owner">Assign owner</SelectItem>
                                  {wfTrigger.startsWith("lead_") && <SelectItem value="update_status">Update lead status</SelectItem>}
                                </SelectContent>
                              </Select>
                              {wfYesAction.type === "assign_owner" ? (
                                <Select value={wfYesAction.user_id ?? ""} disabled={!canManage} onValueChange={(v) => setWfYesAction((a) => ({ ...a, user_id: v }))}>
                                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Choose owner" /></SelectTrigger>
                                  <SelectContent>
                                    {(membersQuery.data ?? []).map((m) => <SelectItem key={m.user_id} value={m.user_id}>{m.display_name || m.user_id}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              ) : wfYesAction.type === "update_status" ? (
                                <Select value={wfYesAction.value ?? "Contacted"} disabled={!canManage} onValueChange={(v) => setWfYesAction((a) => ({ ...a, value: v }))}>
                                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    {["New", "Contacted", "Qualified", "Unqualified"].map((s) => <SelectItem key={s} value={s}>{leadStage(s).label}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              ) : (
                                <Input className="h-8 text-xs" placeholder="Task subject / notification…" disabled={!canManage} value={wfYesAction.subject} onChange={(e) => setWfYesAction((a) => ({ ...a, subject: e.target.value }))} />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* NO Branch */}
                      <div className="flex flex-col items-center">
                        <div className="hidden h-5 w-px bg-border sm:block" />
                        <span className="mb-2 inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                          <XCircle className="h-3 w-3" /> No
                        </span>
                        <div className="w-full rounded-xl border border-rose-200/80 bg-card p-4 shadow-sm dark:border-rose-800/50">
                          <div className="flex items-start gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                              {renderActionIcon(wfNoAction.type)}
                            </div>
                            <div className="min-w-0 flex-1 space-y-2">
                              <Select value={wfNoAction.type} disabled={!canManage} onValueChange={(v) => setWfNoAction((a) => ({ ...a, type: v as ActionDraft["type"] }))}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="notify_owner">Notify owner</SelectItem>
                                  <SelectItem value="create_task">Create follow-up task</SelectItem>
                                  <SelectItem value="assign_owner">Assign owner</SelectItem>
                                  {wfTrigger.startsWith("lead_") && <SelectItem value="update_status">Update lead status</SelectItem>}
                                </SelectContent>
                              </Select>
                              {wfNoAction.type === "assign_owner" ? (
                                <Select value={wfNoAction.user_id ?? ""} disabled={!canManage} onValueChange={(v) => setWfNoAction((a) => ({ ...a, user_id: v }))}>
                                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Choose owner" /></SelectTrigger>
                                  <SelectContent>
                                    {(membersQuery.data ?? []).map((m) => <SelectItem key={m.user_id} value={m.user_id}>{m.display_name || m.user_id}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              ) : wfNoAction.type === "update_status" ? (
                                <Select value={wfNoAction.value ?? "Contacted"} disabled={!canManage} onValueChange={(v) => setWfNoAction((a) => ({ ...a, value: v }))}>
                                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    {["New", "Contacted", "Qualified", "Unqualified"].map((s) => <SelectItem key={s} value={s}>{leadStage(s).label}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              ) : (
                                <Input className="h-8 text-xs" placeholder="Fallback action summary…" disabled={!canManage} value={wfNoAction.subject} onChange={(e) => setWfNoAction((a) => ({ ...a, subject: e.target.value }))} />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {wfFollowupNoResponse && (
                      <>
                        <div className="h-6 w-px bg-border" />
                        <div className="flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm">
                          <Clock className="h-3.5 w-3.5 text-primary" />
                          Create a follow-up task due in {wfFollowupDays} day{wfFollowupDays === 1 ? "" : "s"}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Right Inspector */}
                  <div className="space-y-4 border-t bg-card p-5 lg:border-l lg:border-t-0">
                    <div>
                      <h3 className="text-sm font-semibold">Workflow Settings</h3>
                      <p className="text-xs text-muted-foreground">Configure execution behavior and notifications.</p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="wf-name">Name</Label>
                      <Input id="wf-name" placeholder="e.g. Follow Up – New Lead" disabled={!canManage} value={wfName} onChange={(e) => setWfName(e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="wf-desc">Description</Label>
                      <Textarea id="wf-desc" rows={3} placeholder="Auto follow up for new website leads…" disabled={!canManage} value={wfDescription} onChange={(e) => setWfDescription(e.target.value)} />
                    </div>
                    <div className="space-y-3 border-t pt-3">
                      <label className="flex items-center gap-2.5 text-sm">
                        <Checkbox checked={wfActive} disabled={!canManage} onCheckedChange={(v) => setWfActive(Boolean(v))} />
                        <span>Active</span>
                      </label>
                      <label className="flex items-center gap-2.5 text-sm">
                        <Checkbox checked={wfReentry} disabled={!canManage} onCheckedChange={(v) => setWfReentry(Boolean(v))} />
                        <span>Re-entry allowed</span>
                      </label>
                      <label className="flex items-center gap-2.5 text-sm">
                        <Checkbox checked={wfNotifyOwner} disabled={!canManage} onCheckedChange={(v) => setWfNotifyOwner(Boolean(v))} />
                        <span>Notify owner</span>
                      </label>
                      <label className="flex items-start gap-2.5 text-sm">
                        <Checkbox className="mt-0.5" checked={wfFollowupNoResponse} disabled={!canManage} onCheckedChange={(v) => setWfFollowupNoResponse(Boolean(v))} />
                        <span>Create a follow-up task</span>
                      </label>
                      {wfFollowupNoResponse && (
                        <div className="pl-6">
                          <Label htmlFor="wf-delay" className="text-xs text-muted-foreground">Delay (1–90 days)</Label>
                          <Input id="wf-delay" type="number" min={1} max={90} disabled={!canManage} className="mt-1 h-8 w-28" value={wfFollowupDays} onChange={(e) => setWfFollowupDays(Number(e.target.value))} />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
            ) : (
              <div className="space-y-3">
                {workflowsQuery.isLoading ? (
                  <Card className="p-6 text-sm text-muted-foreground">Loading workflows…</Card>
                ) : workflowsQuery.isError ? (
                  <Card className="p-6 text-sm text-destructive">{(workflowsQuery.error as Error).message}</Card>
                ) : workflows.length === 0 ? (
                  <Card className="flex flex-col items-center justify-center gap-3 p-10 text-center">
                    <GitBranch className="h-9 w-9 text-muted-foreground/60" />
                    <div>
                      <p className="font-medium">No workflow rules yet</p>
                      <p className="mt-1 text-sm text-muted-foreground">Automate lead follow-ups, notifications, and deal handoffs using visual if/else rules.</p>
                    </div>
                    {canManage && (
                      <Button size="sm" onClick={startNewWorkflow}>
                        <Plus className="mr-1.5 h-4 w-4" />
                        Create your first workflow
                      </Button>
                    )}
                  </Card>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {workflows.map((wf) => (
                      <Card key={wf.id} className="flex flex-col justify-between gap-3 p-4">
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <button type="button" className="text-left font-semibold hover:text-primary hover:underline" onClick={() => { setIsCreatingWorkflow(false); setSelectedWorkflowId(wf.id); }}>
                              {wf.name}
                            </button>
                            <Switch checked={wf.is_active} disabled={!canManage || toggleWorkflowActive.isPending} onCheckedChange={(checked) => toggleWorkflowActive.mutate({ id: wf.id, active: checked })} aria-label={`Toggle ${wf.name}`} />
                          </div>
                          {wf.description && <p className="line-clamp-2 text-xs text-muted-foreground">{wf.description}</p>}
                          <Badge variant="secondary">{wf.trigger_event.replace(/_/g, " ")}</Badge>
                        </div>
                        <div className="flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                          <span>Updated {new Date(wf.updated_at).toLocaleDateString()}</span>
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { setIsCreatingWorkflow(false); setSelectedWorkflowId(wf.id); }}>
                            Open builder
                          </Button>
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* ASSIGNMENT RULES */}
          <TabsContent value="assignment" className="space-y-4">
            {assignmentRulesQuery.data?.migrationPending ? (
              <MigrationPendingBanner label="Assignment rules" />
            ) : (
              <>
                {canManage && (
                  <Card className="space-y-4 p-5">
                    <div>
                      <h2 className="font-semibold">Create assignment rule</h2>
                      <p className="text-xs text-muted-foreground">Automatically assign incoming unassigned records to an active member based on priority order.</p>
                    </div>
                    <div className="grid gap-3 md:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label>Rule name</Label>
                        <Input placeholder="Route website leads" value={arName} onChange={(e) => setArName(e.target.value)} />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Module</Label>
                        <Select value={arModule} onValueChange={(v) => { const next = v as CrmAssignmentRule["module_key"]; setArModule(next); setArCondField(ASSIGNMENT_FIELDS[next][0]); }}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="leads">Leads</SelectItem>
                            <SelectItem value="contacts">Contacts</SelectItem>
                            <SelectItem value="deals">Deals</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Assign to user</Label>
                        <Select value={arTargetUser} onValueChange={setArTargetUser}>
                          <SelectTrigger><SelectValue placeholder="Choose active member" /></SelectTrigger>
                          <SelectContent>
                            {(membersQuery.data ?? []).map((m) => (
                              <SelectItem key={m.user_id} value={m.user_id}>{m.display_name || m.user_id}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Condition field</Label>
                        <Select value={arCondField} onValueChange={setArCondField}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {ASSIGNMENT_FIELDS[arModule].map((f) => <SelectItem key={f} value={f}>{f.replace(/_/g, " ")}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Equals value (optional)</Label>
                        <Input value={arCondValue} onChange={(e) => setArCondValue(e.target.value)} placeholder="Website" />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Priority</Label>
                        <Input type="number" value={arPriority} onChange={(e) => setArPriority(Number(e.target.value))} />
                      </div>
                    </div>
                    <Button size="sm" disabled={createAssignmentRule.isPending || arName.trim().length < 2 || !arTargetUser} onClick={() => createAssignmentRule.mutate()}>
                      <Plus className="mr-1.5 h-4 w-4" /> Add assignment rule
                    </Button>
                  </Card>
                )}

                <Card className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Rule</th>
                        <th className="px-4 py-3">Module</th>
                        <th className="px-4 py-3">Assign To</th>
                        <th className="px-4 py-3">Priority</th>
                        <th className="px-4 py-3">Status</th>
                        {canManage && <th className="px-4 py-3 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {(assignmentRulesQuery.data?.rows ?? []).map((rule) => (
                        <tr key={rule.id} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{rule.name}</td>
                          <td className="px-4 py-3 capitalize">{rule.module_key}</td>
                          <td className="px-4 py-3">{rule.assign_to_user_id ? memberMap.get(rule.assign_to_user_id) ?? rule.assign_to_user_id : "—"}</td>
                          <td className="px-4 py-3">{rule.priority}</td>
                          <td className="px-4 py-3"><Badge variant={rule.is_active ? "default" : "secondary"}>{rule.is_active ? "Active" : "Paused"}</Badge></td>
                          {canManage && (
                            <td className="px-4 py-3 text-right">
                              <Button variant="ghost" size="sm" onClick={() => setDeleteTarget({ table: "crm_assignment_rules", id: rule.id, label: rule.name })}>
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))}
                      {(assignmentRulesQuery.data?.rows ?? []).length === 0 && (
                        <tr><td colSpan={canManage ? 6 : 5} className="px-4 py-8 text-center text-muted-foreground">No assignment rules configured yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                </Card>
              </>
            )}
          </TabsContent>

          {/* SCORING RULES */}
          <TabsContent value="scoring" className="space-y-4">
            {scoringRulesQuery.data?.migrationPending ? (
              <MigrationPendingBanner label="Lead scoring rules" />
            ) : (
              <>
                {canManage && (
                  <Card className="space-y-4 p-5">
                    <div>
                      <h2 className="font-semibold">Create lead scoring rule</h2>
                      <p className="text-xs text-muted-foreground">Adjust lead scores automatically (−100 to +100) based on profile completeness and source signals.</p>
                    </div>
                    <div className="grid gap-3 md:grid-cols-5">
                      <Input placeholder="Rule name" value={srName} onChange={(e) => setSrName(e.target.value)} className="md:col-span-2" />
                      <Select value={srField} onValueChange={setSrField}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {SCORING_FIELDS.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={srOperator} onValueChange={(v) => setSrOperator(v as CrmScoringRule["operator"])}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="equals">equals</SelectItem>
                          <SelectItem value="contains">contains</SelectItem>
                          <SelectItem value="is_not_empty">is not empty</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input type="number" min={-100} max={100} placeholder="+10" value={srDelta} onChange={(e) => setSrDelta(Number(e.target.value))} />
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      {srOperator !== "is_not_empty" && (
                        <Input placeholder="Match value (e.g. Referral)" value={srValue} onChange={(e) => setSrValue(e.target.value)} className="max-w-xs" />
                      )}
                      <Button size="sm" disabled={createScoringRule.isPending || srName.trim().length < 2} onClick={() => createScoringRule.mutate()}>
                        <Plus className="mr-1.5 h-4 w-4" /> Add scoring rule
                      </Button>
                    </div>
                  </Card>
                )}
                <Card className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Rule</th>
                        <th className="px-4 py-3">Field</th>
                        <th className="px-4 py-3">Condition</th>
                        <th className="px-4 py-3">Points</th>
                        <th className="px-4 py-3">Status</th>
                        {canManage && <th className="px-4 py-3 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {(scoringRulesQuery.data?.rows ?? []).map((rule) => (
                        <tr key={rule.id} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{rule.name}</td>
                          <td className="px-4 py-3">{rule.field_key}</td>
                          <td className="px-4 py-3">{rule.operator.replace(/_/g, " ")}{rule.match_value ? ` "${rule.match_value}"` : ""}</td>
                          <td className="px-4 py-3 font-semibold text-primary">{rule.score_delta >= 0 ? `+${rule.score_delta}` : rule.score_delta}</td>
                          <td className="px-4 py-3"><Badge variant={rule.is_active ? "default" : "secondary"}>{rule.is_active ? "Active" : "Paused"}</Badge></td>
                          {canManage && (
                            <td className="px-4 py-3 text-right">
                              <Button variant="ghost" size="sm" onClick={() => setDeleteTarget({ table: "crm_scoring_rules", id: rule.id, label: rule.name })}>
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))}
                      {(scoringRulesQuery.data?.rows ?? []).length === 0 && (
                        <tr><td colSpan={canManage ? 6 : 5} className="px-4 py-8 text-center text-muted-foreground">No scoring rules configured yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                </Card>
              </>
            )}
          </TabsContent>

          {/* RUN HISTORY */}
          <TabsContent value="history" className="space-y-4">
            {runsQuery.data?.migrationPending ? (
              <MigrationPendingBanner label="Workflow run history" />
            ) : (
              <Card className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Executed</th>
                      <th className="px-4 py-3">Entity</th>
                      <th className="px-4 py-3">Trigger</th>
                      <th className="px-4 py-3">Branch</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(runsQuery.data?.rows ?? []).map((run) => (
                      <tr key={run.id} className="border-b last:border-0">
                        <td className="px-4 py-3 whitespace-nowrap">{new Date(run.executed_at).toLocaleString()}</td>
                        <td className="px-4 py-3 capitalize">{run.entity_type} · <span className="font-mono text-xs">{run.entity_id.slice(0, 8)}</span></td>
                        <td className="px-4 py-3">{run.trigger_event.replace(/_/g, " ")}</td>
                        <td className="px-4 py-3 uppercase text-xs font-medium">{run.branch_taken ?? "—"}</td>
                        <td className="px-4 py-3">
                          <Badge variant={run.status === "succeeded" ? "default" : run.status === "failed" ? "destructive" : "secondary"}>{run.status}</Badge>
                        </td>
                        <td className="max-w-xs truncate px-4 py-3 text-xs text-muted-foreground">
                          {run.error_message || JSON.stringify(run.actions_executed)}
                        </td>
                      </tr>
                    ))}
                    {(runsQuery.data?.rows ?? []).length === 0 && (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No workflow runs recorded yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </Card>
            )}
          </TabsContent>
        </Tabs>
      </div>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.label}?</AlertDialogTitle>
            <AlertDialogDescription>This removes the rule from your company CRM configuration. Existing record data will not be deleted.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => deleteTarget && deleteItem.mutate(deleteTarget)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
