import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { Activity, ArrowDownUp, CalendarDays, CheckCircle2, Clock3, DollarSign, GitBranch, History, LayoutGrid, List, Loader2, Pencil, Plus, Target, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmAsyncRecordSelect } from "@/components/crm/CrmAsyncRecordSelect";
import { CrmKanbanStageColumn } from "@/components/crm/CrmKanbanStageColumn";
import { CrmPipelineExperienceControls } from "@/components/crm/CrmPipelineExperienceControls";
import { CrmStageTransitionDialog } from "@/components/crm/CrmStageTransitionDialog";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { CrmFilterSidebar } from "@/components/crm/CrmFilterSidebar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useCrmDealsPage } from "@/hooks/useCrmPagedLists";
import { useCrmDealDateMetrics, useCrmDealPipelineMetrics } from "@/hooks/useCrmMetrics";
import { useCreateCrmDeal, useCrmDealStageHistory, useCrmPipelines, useCrmPipelineStages, useMoveCrmDealStage, useUpdateCrmDeal, useCrmDealStageAgeingMetrics, useCrmPipelineBoardPreferences, useCrmPipelineStageRequirements } from "@/hooks/useCrmDeals";
import { useBulkAssignCrmDeals, useBulkMoveCrmDealsStage } from "@/hooks/useCrmBulkActions";
import type { CrmDealSearchRow, CrmDealStageHistory, CrmPipeline, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import type { TeamMember } from "@/lib/tenantAdmin";
import { createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";
import { supabase } from "@/integrations/supabase/client";
import { DEFAULT_CRM_BOARD_CARD_FIELDS, formatStageAge, getMissingStageRequiredFields, type CrmBoardCardField, type CrmPipelineStageRequirement } from "@/lib/crm/pipelineExperience";

const emptyHistory: CrmDealStageHistory[] = [];
const emptyPipelines: CrmPipeline[] = [];
const emptyStages: CrmPipelineStage[] = [];
const emptyMembers: TeamMember[] = [];
type MoneyItem = { amount: number; currency: string };
type OwnerMetric = { count: number; wonCount: number; lostCount: number; open: MoneyItem[]; won: MoneyItem[]; lost: MoneyItem[] };

type DealDraft = {
  title: string; pipeline_id: string; stage_id: string; account_id: string; contact_id: string;
  description: string; amount: string; currency: string; owner_id: string; expected_close_date: string;
};
function blankDraft(userId = ""): DealDraft {
  return { title: "", pipeline_id: "", stage_id: "", account_id: "", contact_id: "", description: "", amount: "0", currency: "NGN", owner_id: userId, expected_close_date: "" };
}
function money(amount: number, currency: string) {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(amount) || 0); }
  catch { return `${currency} ${(Number(amount) || 0).toLocaleString()}`; }
}
function currencyTotals(items: MoneyItem[]) {
  const totals = new Map<string, number>();
  for (const item of items) totals.set(item.currency, (totals.get(item.currency) ?? 0) + Number(item.amount || 0));
  return totals.size ? [...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => money(amount, currency)).join(" · ") : money(0, "NGN");
}
function dateLabel(value: string | null) {
  if (!value) return "No close date";
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? "No close date" : format(parsed, "MMM d, yyyy");
}

export default function CrmDeals() {
  const { companyId, user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const crmProfiles = crmAccess.data?.profiles ?? [];
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<CrmDealSearchRow | null>(null);
  const assignmentTargets = useCrmAssignmentTargets("crm.deals.assign", editingDeal?.owner_id ?? null);
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = roles.includes("company_admin");
  const isStaff = roles.includes("staff_user");
  const crmAdmin = crmProfiles.includes("crm_admin");
  const salesManager = crmProfiles.includes("sales_manager");
  const salesRep = crmProfiles.includes("sales_rep");
  const canAssignDeals = (assignmentTargets.data?.length ?? 0) > 0;
  const canManagePipelines = Boolean(crmAccess.data?.canManagePipelines);
  const canCreate = isAdmin || isStaff || crmAdmin || salesManager || salesRep;
  const [view, setView] = useState<"kanban" | "list">("kanban");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.deals.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("deals"));
  const [dealPage, setDealPage] = useState(1);
  const [dealPageSize, setDealPageSize] = useState(25);
  const [selectedDealIds, setSelectedDealIds] = useState<string[]>([]);
  const [bulkDealOwner, setBulkDealOwner] = useState("");
  const [bulkDealStageId, setBulkDealStageId] = useState("");

  const pipelinesQuery = useCrmPipelines();
  const stagesQuery = useCrmPipelineStages();
  const teamQuery = useTeam();
  const createDeal = useCreateCrmDeal();
  const updateDeal = useUpdateCrmDeal();
  const moveDeal = useMoveCrmDealStage();
  const bulkAssignDeals = useBulkAssignCrmDeals();
  const bulkMoveDeals = useBulkMoveCrmDealsStage();

  const pipelines = pipelinesQuery.data ?? emptyPipelines;
  const stages = stagesQuery.data ?? emptyStages;
  const allMembers = teamQuery.data?.members ?? emptyMembers;
  const members = allMembers.filter((member) => member.status === "Active");
  const defaultPipelineId = pipelines.find((pipeline) => pipeline.is_default)?.id ?? pipelines[0]?.id ?? "";
  const [selectedPipelineId, setSelectedPipelineId] = useState("");
  const activePipelineId = selectedPipelineId || defaultPipelineId;
  const activePipeline = pipelines.find((pipeline) => pipeline.id === activePipelineId);
  const activeStages = stages.filter((stage) => stage.pipeline_id === activePipelineId).sort((a, b) => a.position - b.position);
  const openStageIds = activeStages.filter((stage) => !stage.is_won && !stage.is_lost).map((stage) => stage.id);
  const boardPreferencesQuery = useCrmPipelineBoardPreferences(activePipelineId || undefined);
  const stageRequirementsQuery = useCrmPipelineStageRequirements(activePipelineId || undefined);
  const stageAgeingQuery = useCrmDealStageAgeingMetrics(activePipelineId || undefined);
  const boardFields = boardPreferencesQuery.data?.card_fields ?? DEFAULT_CRM_BOARD_CARD_FIELDS;
  const requirementsByStage = useMemo(() => new Map((stageRequirementsQuery.data ?? []).map((item) => [item.stage_id, item])), [stageRequirementsQuery.data]);
  const ageMetricsByStage = useMemo(() => new Map((stageAgeingQuery.data ?? []).map((item) => [item.stage_id, item])), [stageAgeingQuery.data]);

  const dealsQuery = useCrmDealsPage(activePipelineId || undefined, { search, filters, sort, page: dealPage, pageSize: dealPageSize, enabled: view === "list" });
  const pipelineMetricsQuery = useCrmDealPipelineMetrics(activePipelineId || undefined);
  const dateMetricsQuery = useCrmDealDateMetrics(activePipelineId || undefined, openStageIds);
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null);
  const historyQuery = useCrmDealStageHistory(expandedHistory ?? undefined);
  const history = historyQuery.data ?? emptyHistory;

  const deals = dealsQuery.data?.rows ?? [];
  const totalFilteredDeals = dealsQuery.data?.totalCount ?? 0;
  const pageCount = dealsQuery.data?.pageCount ?? 1;
  const selectableDealIds = deals.filter((deal) =>
    (isAdmin || crmAdmin || salesManager || ((isStaff || salesRep) && deal.owner_id === user?.id))
    && !activeStages.some((stage) => stage.id === deal.stage_id && (stage.is_won || stage.is_lost))
  ).slice(0, 50).map((deal) => deal.id);
  const allSelectableDealsSelected = selectableDealIds.length > 0 && selectableDealIds.every((id) => selectedDealIds.includes(id));
  const bulkEligibleStages = activeStages.filter((stage) => !stage.is_won && !stage.is_lost
    && !(requirementsByStage.get(stage.id)?.required_fields.length)
    && !(requirementsByStage.get(stage.id)?.checklist_items.length));
  const metricRows = pipelineMetricsQuery.data ?? [];
  const stageById = useMemo(() => new Map(stages.map((stage) => [stage.id, stage])), [stages]);
  const memberNames = useMemo(() => new Map(allMembers.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [allMembers]);
  const dynamicOptions = useMemo(() => ({
    pipelines: pipelines.map((pipeline) => ({ value: pipeline.id, label: pipeline.name })),
    stages: activeStages.map((stage) => ({ value: stage.id, label: stage.name })),
    users: [
      ...members.map((member) => ({ value: member.user_id, label: member.display_name || member.email || "Team member" })),
      ...(!canAssignDeals && user ? [{ value: user.id, label: "Me" }] : []),
    ],
  }), [pipelines, activeStages, members, canAssignDeals, user]);

  useEffect(() => {
    if (!selectedPipelineId && defaultPipelineId) setSelectedPipelineId(defaultPipelineId);
  }, [defaultPipelineId, selectedPipelineId]);
  useEffect(() => { setDealPage(1); }, [activePipelineId, search, filters, sort]);
  useEffect(() => { setSelectedDealIds([]); }, [activePipelineId, search, filters, sort, dealPage, dealPageSize, view]);
  useEffect(() => {
    if (!dealsQuery.isLoading && dealPage > pageCount) setDealPage(pageCount);
  }, [dealsQuery.isLoading, dealPage, pageCount]);

  const pipelineDealCount = metricRows.reduce((sum, row) => sum + Number(row.deal_count || 0), 0);
  const openRows = metricRows.filter((row) => !row.is_won && !row.is_lost);
  const wonRows = metricRows.filter((row) => row.is_won);
  const lostRows = metricRows.filter((row) => row.is_lost);
  const countRows = (rows: typeof metricRows) => rows.reduce((sum, row) => sum + Number(row.deal_count || 0), 0);
  const openDealCount = countRows(openRows);
  const wonDealCount = countRows(wonRows);
  const lostDealCount = countRows(lostRows);
  const closedDeals = wonDealCount + lostDealCount;
  const winRateLabel = closedDeals ? `${Math.round((wonDealCount / closedDeals) * 100)}%` : "—";
  const pipelineValueLabel = currencyTotals(openRows.map((row) => ({ amount: Number(row.total_amount), currency: row.currency })));
  const weightedForecastLabel = currencyTotals(openRows.map((row) => ({ amount: Number(row.weighted_amount), currency: row.currency })));
  const wonValueLabel = currencyTotals(wonRows.map((row) => ({ amount: Number(row.total_amount), currency: row.currency })));
  const lostValueLabel = currencyTotals(lostRows.map((row) => ({ amount: Number(row.total_amount), currency: row.currency })));
  const dateMetrics = dateMetricsQuery.data ?? { closeSoon: 0, overdue: 0 };
  const stageCounts = useMemo(() => {
    const values = new Map<string, number>();
    for (const row of metricRows) values.set(row.stage_id, (values.get(row.stage_id) ?? 0) + Number(row.deal_count || 0));
    return values;
  }, [metricRows]);
  const stageColumnStats = useMemo(() => {
    const values = new Map<string, { dealCount: number; averageAgeDays: number | null; oldestAgeDays: number | null; valueByCurrency: Array<{ currency: string; amount: number }> }>();
    for (const stage of activeStages) {
      const rows = metricRows.filter((row) => row.stage_id === stage.id);
      const totals = new Map<string, number>();
      for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + Number(row.total_amount || 0));
      const age = ageMetricsByStage.get(stage.id);
      values.set(stage.id, {
        dealCount: rows.reduce((sum, row) => sum + Number(row.deal_count || 0), 0),
        averageAgeDays: age ? Number(age.average_age_days) : null,
        oldestAgeDays: age ? Number(age.oldest_age_days) : null,
        valueByCurrency: [...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount })),
      });
    }
    return values;
  }, [activeStages, metricRows, ageMetricsByStage]);
  const ownerPerformance = useMemo(() => {
    const grouped = new Map<string, OwnerMetric>();
    for (const row of metricRows) {
      const count = Number(row.deal_count || 0);
      const current = grouped.get(row.owner_id) ?? { count: 0, wonCount: 0, lostCount: 0, open: [], won: [], lost: [] };
      const item = { amount: Number(row.total_amount), currency: row.currency };
      current.count += count;
      if (row.is_won) { current.wonCount += count; current.won.push(item); }
      else if (row.is_lost) { current.lostCount += count; current.lost.push(item); }
      else current.open.push(item);
      grouped.set(row.owner_id, current);
    }
    return [...grouped.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [metricRows]);

  const [pendingTransition, setPendingTransition] = useState<{ deal: CrmDealSearchRow; stage: CrmPipelineStage; requirements: CrmPipelineStageRequirement | null } | null>(null);
  const [draft, setDraft] = useState<DealDraft>(() => blankDraft(user?.id));
  useEffect(() => {
    if (searchParams.get("create") === "1" && canCreate && activePipelineId) {
      const initialStage = activeStages.find((stage) => !stage.is_won && !stage.is_lost) ?? activeStages[0];
      setEditingDeal(null);
      setDraft({ ...blankDraft(user?.id), pipeline_id: activePipelineId, stage_id: initialStage?.id ?? "" });
      setDialogOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canCreate, activePipelineId, activeStages, user?.id]);

  const openCreate = () => {
    const initialStage = activeStages.find((stage) => !stage.is_won && !stage.is_lost) ?? activeStages[0];
    setEditingDeal(null);
    setDraft({ ...blankDraft(user?.id), pipeline_id: activePipelineId, stage_id: initialStage?.id ?? "" });
    setDialogOpen(true);
  };
  const openEdit = (deal: CrmDealSearchRow) => {
    setEditingDeal(deal);
    setDraft({ title: deal.title, pipeline_id: deal.pipeline_id, stage_id: deal.stage_id, account_id: deal.account_id, contact_id: deal.contact_id ?? "", description: deal.description ?? "", amount: String(deal.amount), currency: deal.currency, owner_id: deal.owner_id, expected_close_date: deal.expected_close_date ?? "" });
    setDialogOpen(true);
  };

  const submitDeal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const amount = Number(draft.amount);
    if (!draft.title.trim() || !draft.account_id || !draft.pipeline_id || !draft.stage_id || !draft.owner_id || !Number.isFinite(amount) || amount < 0) {
      toast.error("Complete the required deal details and enter a valid amount.");
      return;
    }
    const payload = {
      account_id: draft.account_id, contact_id: draft.contact_id || null, title: draft.title.trim(),
      description: draft.description.trim() || null, amount, currency: draft.currency.trim().toUpperCase(),
      expected_close_date: draft.expected_close_date || null,
    };
    try {
      if (editingDeal) {
        await updateDeal.mutateAsync({ id: editingDeal.id, ...payload, ...(canAssignDeals ? { owner_id: draft.owner_id } : {}) });
        toast.success("Deal updated");
      } else {
        await createDeal.mutateAsync({ ...payload, pipeline_id: draft.pipeline_id, stage_id: draft.stage_id, owner_id: canAssignDeals ? draft.owner_id : user?.id ?? draft.owner_id });
        toast.success("Deal created");
      }
      setDialogOpen(false);
    } catch (error) {
      toast.error(editingDeal ? "Deal could not be updated" : "Deal could not be created", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  const moveToStage = async (dealId: string, stageId: string) => {
    const target = stageById.get(stageId);
    if (!target || !companyId) return;
    if (stageRequirementsQuery.isLoading || stageRequirementsQuery.isError) {
      toast.error("Stage requirements are not available yet", { description: "Reload the pipeline and try again." });
      return;
    }
    const requirements = requirementsByStage.get(stageId) ?? null;
    const requiresConfirmation = target.is_lost
      || (requirements?.required_fields.length ?? 0) > 0
      || (requirements?.checklist_items.length ?? 0) > 0;
    if (requiresConfirmation) {
      try {
        const { data, error } = await supabase.from("crm_deals_search").select("*")
          .eq("id", dealId).eq("company_id", companyId).maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("Deal not found or no longer available.");
        setPendingTransition({ deal: data as CrmDealSearchRow, stage: target, requirements });
      } catch (error) {
        toast.error("Stage transition could not be prepared", { description: error instanceof Error ? error.message : "Try again." });
      }
      return;
    }
    try {
      await moveDeal.mutateAsync({ dealId, stageId });
      toast.success("Deal stage updated");
    } catch (error) {
      toast.error("Deal stage could not be updated", { description: error instanceof Error ? error.message : "Check your permissions." });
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

  const runBulkDealAssignment = async () => {
    if (!canAssignDeals || !bulkDealOwner || selectedDealIds.length === 0) return;
    try {
      const updated = await bulkAssignDeals.mutateAsync({ dealIds: selectedDealIds, ownerId: bulkDealOwner });
      toast.success(`${updated} deal${updated === 1 ? "" : "s"} reassigned.`);
      setSelectedDealIds([]);
      setBulkDealOwner("");
    } catch (error) {
      toast.error("Bulk deal assignment failed", { description: error instanceof Error ? error.message : "Check your permissions and try again." });
    }
  };
  const runBulkDealStageMove = async () => {
    if (!bulkDealStageId || selectedDealIds.length === 0) return;
    try {
      const updated = await bulkMoveDeals.mutateAsync({ dealIds: selectedDealIds, stageId: bulkDealStageId });
      toast.success(`Bulk stage operation processed ${updated} deal${updated === 1 ? "" : "s"}.`);
      setSelectedDealIds([]);
      setBulkDealStageId("");
    } catch (error) {
      toast.error("Bulk stage move failed", { description: error instanceof Error ? error.message : "Use individual transitions where a reason or checklist is required." });
    }
  };

  const renderHistory = () => (
    <div className="mt-3 border-t border-border pt-3">
      {historyQuery.isLoading ? <p className="text-xs text-muted-foreground">Loading stage history…</p>
        : history.length === 0 ? <p className="text-xs text-muted-foreground">No stage history recorded.</p>
          : <ol className="flex flex-col gap-2">{history.map((item) => <li key={item.id} className="flex items-start justify-between gap-3 text-xs"><span className="min-w-0 text-muted-foreground">{item.from_stage_id ? stageById.get(item.from_stage_id)?.name ?? "Previous stage" : "Deal created"} <ArrowDownUp className="mx-1 inline h-3 w-3" /> {stageById.get(item.to_stage_id)?.name ?? "Stage"}{item.change_reason ? ` · ${item.change_reason}` : ""}{item.transition_checklist?.length ? <span className="mt-1 block text-muted-foreground">Checklist completed: {item.transition_checklist.map((entry) => entry.label).join(", ")}</span> : null}</span><span className="shrink-0 text-muted-foreground">{format(new Date(item.changed_at), "MMM d, yyyy")}</span></li>)}</ol>}
    </div>
  );


  const renderDealCard = (deal: CrmDealSearchRow) => {
    const stage = stageById.get(deal.stage_id);
    const canEdit = isAdmin || crmAdmin || salesManager || ((isStaff || salesRep) && deal.owner_id === user?.id);
    const show = (field: CrmBoardCardField) => boardFields.includes(field);
    return <Card key={deal.id} draggable={canEdit} onDragStart={(event) => event.dataTransfer.setData("text/plain", deal.id)} className="min-w-0 cursor-default">
      <CardContent className="flex flex-col gap-3 p-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold"><Link className="hover:text-primary hover:underline" to={`/app/crm/deals/${deal.id}`}>{deal.title}</Link></p>
          {show("account_name") && <p className="mt-1 truncate text-xs text-muted-foreground">{deal.account_name ?? "Customer account"}</p>}
          {show("contact_name") && <p className="mt-1 truncate text-xs text-muted-foreground">{deal.contact_name ?? "No primary contact"}</p>}
          {show("description") && deal.description && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{deal.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2"><Badge variant={stage?.is_won ? "default" : stage?.is_lost ? "destructive" : "secondary"}>{stage?.name ?? "Unassigned stage"}</Badge><Badge variant="outline">{Number(stage?.probability ?? 0)}%</Badge></div>
        {show("amount") && <p className="text-sm font-semibold tabular-nums">{money(Number(deal.amount), deal.currency)}</p>}
        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
          {show("owner_id") && <span>{memberNames.get(deal.owner_id) ?? (deal.owner_id === user?.id ? "Me" : "Owner")}</span>}
          {show("expected_close_date") && <span>{dateLabel(deal.expected_close_date)}</span>}
          {show("created_at") && <span>Created {format(new Date(deal.created_at), "MMM d, yyyy")}</span>}
        </div>
        {show("stage_age_days") && <p className="text-xs font-medium text-muted-foreground">{formatStageAge(deal.stage_age_days)}</p>}
        {canEdit && <div className="flex items-center gap-2 border-t border-border pt-2"><Button size="sm" variant="outline" className="h-8" onClick={() => openEdit(deal)}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button><Select value={deal.stage_id} onValueChange={(value) => void moveToStage(deal.id, value)}><SelectTrigger aria-label={`Move ${deal.title} to stage`} className="h-8 flex-1 text-xs"><SelectValue placeholder="Move stage" /></SelectTrigger><SelectContent>{stages.filter((item) => item.pipeline_id === deal.pipeline_id).map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select></div>}
        <Button size="sm" variant="ghost" className="h-7 justify-start px-1 text-xs text-muted-foreground" onClick={() => setExpandedHistory((value) => value === deal.id ? null : deal.id)}><History className="mr-1 h-3.5 w-3.5" />{expandedHistory === deal.id ? "Hide stage history" : "View stage history"}</Button>
        {expandedHistory === deal.id && renderHistory()}
      </CardContent>
    </Card>;
  };


  const loading = pipelinesQuery.isLoading || stagesQuery.isLoading || pipelineMetricsQuery.isLoading || dateMetricsQuery.isLoading || boardPreferencesQuery.isLoading || stageRequirementsQuery.isLoading || stageAgeingQuery.isLoading || (view === "list" && dealsQuery.isLoading);
  const failed = pipelinesQuery.isError || stagesQuery.isError || pipelineMetricsQuery.isError || dateMetricsQuery.isError || boardPreferencesQuery.isError || stageRequirementsQuery.isError || stageAgeingQuery.isError || (view === "list" && dealsQuery.isError);
  const saving = createDeal.isPending || updateDeal.isPending;

  return <div>
    <PageHeader title="Deals & sales pipeline" description="Track opportunities from qualification through negotiation, and forecast the value of your sales pipeline." actions={canCreate ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Create deal</Button> : undefined} />
    <CrmNavigation />
    <main className="flex flex-col gap-5 p-6">
      {failed && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Deals and pipelines could not be loaded. Confirm the CRM pipeline database migration and your company access.</p>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2"><GitBranch className="h-4 w-4 text-muted-foreground" /><span className="text-sm font-medium">Pipeline</span><Select value={activePipelineId} onValueChange={setSelectedPipelineId}><SelectTrigger className="w-[220px]"><SelectValue placeholder="Choose pipeline" /></SelectTrigger><SelectContent>{pipelines.map((pipeline) => <SelectItem key={pipeline.id} value={pipeline.id}>{pipeline.name}{pipeline.is_default ? " · Default" : ""}</SelectItem>)}</SelectContent></Select></div>
        <div className="flex self-start rounded-md border p-1 sm:self-auto"><Button aria-label="Kanban view" variant={view === "kanban" ? "secondary" : "ghost"} size="sm" className="h-8 px-2" onClick={() => setView("kanban")}><LayoutGrid className="h-4 w-4" /></Button><Button aria-label="List view" variant={view === "list" ? "secondary" : "ghost"} size="sm" className="h-8 px-2" onClick={() => setView("list")}><List className="h-4 w-4" /></Button></div>
      </div>
      <Card className="p-3"><CrmSavedViewsToolbar moduleKey="deals" showAdvancedFilterButton={false} search={search} onSearchChange={(value) => { setSearch(value); setDealPage(1); }} searchPlaceholder="Search deal, account or contact" filters={filters} onFiltersChange={(value) => { setFilters(value); setDealPage(1); }} sort={sort} onSortChange={(value) => { setSort(value); setDealPage(1); }} visibleColumns={visibleColumns} onVisibleColumnsChange={setVisibleColumns} showColumnSelector={view === "list"} dynamicOptions={dynamicOptions} /></Card>
      {activePipelineId && <CrmPipelineExperienceControls key={activePipelineId} pipelineId={activePipelineId} stages={activeStages} canManage={canManagePipelines} showBoardFields={view === "kanban"} />}
       {view === "list" && selectedDealIds.length > 0 && <Card className="flex flex-wrap items-center gap-2 p-3">
         <span className="mr-2 text-sm font-medium">{selectedDealIds.length} selected (maximum 50)</span>
         <Select value={bulkDealStageId} onValueChange={setBulkDealStageId}>
           <SelectTrigger className="h-9 w-52" aria-label="Bulk move deals to stage"><SelectValue placeholder="Move to open stage" /></SelectTrigger>
           <SelectContent>{bulkEligibleStages.map((stage) => <SelectItem key={stage.id} value={stage.id}>{stage.name}</SelectItem>)}</SelectContent>
         </Select>
         <Button size="sm" disabled={!bulkDealStageId || bulkMoveDeals.isPending} onClick={() => void runBulkDealStageMove()}>Move stage</Button>
         {canAssignDeals && <>
           <Select value={bulkDealOwner} onValueChange={setBulkDealOwner}>
             <SelectTrigger className="h-9 w-48" aria-label="Bulk deal owner"><SelectValue placeholder="Assign owner" /></SelectTrigger>
             <SelectContent>{(assignmentTargets.data ?? []).map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>)}</SelectContent>
           </Select>
           <Button size="sm" variant="outline" disabled={!bulkDealOwner || bulkAssignDeals.isPending} onClick={() => void runBulkDealAssignment()}>Assign owner</Button>
         </>}
         <Button size="sm" variant="ghost" onClick={() => setSelectedDealIds([])}>Clear selection</Button>
         <span className="w-full text-xs text-muted-foreground">Batch stage changes support ordinary open stages only. Won/Lost stages and stages with required fields or checklists must be completed one deal at a time.</span>
       </Card>}

      <section aria-label="Sales forecast summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Open pipeline value</CardTitle><DollarSign className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : pipelineValueLabel}</p><p className="mt-1 text-xs text-muted-foreground">{openDealCount} active opportunities</p></CardContent></Card>
        <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Weighted forecast</CardTitle><TrendingUp className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : weightedForecastLabel}</p><p className="mt-1 text-xs text-muted-foreground">Open amount multiplied by stage probability</p></CardContent></Card>
        <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Won value</CardTitle><CheckCircle2 className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : wonValueLabel}</p><p className="mt-1 text-xs text-muted-foreground">{wonDealCount} won deals in this pipeline</p></CardContent></Card>
        <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Lost value</CardTitle><Target className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : lostValueLabel}</p><p className="mt-1 text-xs text-muted-foreground">{lostDealCount} lost deals in this pipeline</p></CardContent></Card>
        <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Win rate</CardTitle><CheckCircle2 className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : winRateLabel}</p><p className="mt-1 text-xs text-muted-foreground">Won share of closed deals{closedDeals ? ` (${closedDeals} closed)` : " · No closed deals yet"}</p></CardContent></Card>
        <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Closing in 30 days</CardTitle><CalendarDays className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : dateMetrics.closeSoon}</p><p className="mt-1 text-xs text-muted-foreground">Open deals with near-term close dates</p></CardContent></Card>
        <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Overdue close dates</CardTitle><Clock3 className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : dateMetrics.overdue}</p><p className="mt-1 text-xs text-muted-foreground">Open deals past their expected close date</p></CardContent></Card>
      </section>

      <Card><CardHeader><CardTitle>Stage distribution</CardTitle><CardDescription>Pipeline-wide deal counts; these totals do not change when you search the list.</CardDescription></CardHeader><CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {activeStages.map((stage) => { const count = stageCounts.get(stage.id) ?? 0; const share = pipelineDealCount ? Math.round(count / pipelineDealCount * 100) : 0; return <div key={stage.id} className="flex flex-col gap-2"><div className="flex items-center justify-between gap-2 text-sm"><span className="font-medium">{stage.name}</span><span className="text-muted-foreground tabular-nums">{count} · {share}%</span></div><div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${stage.name} deal distribution`} aria-valuenow={count} aria-valuemin={0} aria-valuemax={Math.max(pipelineDealCount, 1)}><div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} /></div></div>; })}
      </CardContent></Card>

      <div className="grid min-w-0 gap-4 lg:grid-cols-[292px_minmax(0,1fr)] lg:items-start">
        <CrmFilterSidebar
          moduleKey="deals"
          value={filters}
          onApply={(next) => { setFilters(next); setDealPage(1); }}
          dynamicOptions={dynamicOptions}
        />
        <div className="min-w-0 space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3"><div><CardTitle>{activePipeline?.name ?? "Sales pipeline"}</CardTitle><CardDescription>{view === "kanban" ? "Each stage loads its own cards. Load more in a stage to reveal additional opportunities." : "Search, filter and browse opportunities one page at a time."}</CardDescription></div><Badge variant="outline">{view === "list" ? totalFilteredDeals : pipelineDealCount} deals</Badge></CardHeader>
        <CardContent>
          {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading sales pipeline</div>
            : !activePipeline ? <div className="py-12 text-center"><Target className="mx-auto h-8 w-8 text-muted-foreground" /><h2 className="mt-3 font-medium">No sales pipeline yet</h2><p className="mt-1 text-sm text-muted-foreground">The CRM pipeline migration creates a default pipeline for each company.</p></div>
              : view === "kanban" ? <div className="flex gap-4 overflow-x-auto pb-3">{activeStages.map((stage) => <CrmKanbanStageColumn key={stage.id} pipelineId={activePipelineId} stage={stage} search={search} filters={filters} sort={sort} stats={stageColumnStats.get(stage.id)} renderDeal={renderDealCard} onDropDeal={(dealId) => { if (canCreate) void moveToStage(dealId, stage.id); }} />)}</div>
                : totalFilteredDeals === 0 ? <div className="py-12 text-center"><Activity className="mx-auto h-8 w-8 text-muted-foreground" /><h2 className="mt-3 font-medium">{pipelineDealCount ? "No deals match these filters" : "No deals in this pipeline yet"}</h2><p className="mt-1 text-sm text-muted-foreground">Adjust your search or create a deal to start tracking sales opportunities.</p>{canCreate && !pipelineDealCount && <Button className="mt-4" size="sm" onClick={openCreate}><Plus className="mr-1 h-4 w-4" />Create first deal</Button>}</div>
                  : <><div className="overflow-x-auto"><table className="w-full min-w-[850px] text-sm"><thead className="border-b bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="w-10 px-3 py-3"><Checkbox checked={allSelectableDealsSelected} onCheckedChange={(checked) => setSelectedDealIds(checked ? [...selectableDealIds] : [])} aria-label="Select up to 50 editable deals on this page" /></th><th className="px-3 py-3">Deal</th>{visibleColumns.includes("account_id") && <th className="px-3 py-3">Account</th>}{visibleColumns.includes("stage_id") && <th className="px-3 py-3">Stage</th>}{visibleColumns.includes("amount") && <th className="px-3 py-3">Amount</th>}{visibleColumns.includes("owner_id") && <th className="px-3 py-3">Owner</th>}{visibleColumns.includes("expected_close_date") && <th className="px-3 py-3">Expected close</th>}{visibleColumns.includes("created_at") && <th className="px-3 py-3">Created</th>}<th className="px-3 py-3 text-right">Actions</th></tr></thead><tbody>{deals.map((deal) => { const stage = stageById.get(deal.stage_id); const canEdit = isAdmin || crmAdmin || salesManager || ((isStaff || salesRep) && deal.owner_id === user?.id); return <tr key={deal.id} className="border-b last:border-0"><td className="w-10 px-3 py-3"><Checkbox checked={selectedDealIds.includes(deal.id)} disabled={!canEdit || activeStages.some((stage) => stage.id === deal.stage_id && (stage.is_won || stage.is_lost)) || (selectedDealIds.length >= 50 && !selectedDealIds.includes(deal.id))} onCheckedChange={(checked) => setSelectedDealIds((current) => checked ? [...current, deal.id] : current.filter((id) => id !== deal.id))} aria-label={`Select ${deal.title}`} /></td><td className="px-3 py-3"><p className="font-medium"><Link className="hover:text-primary hover:underline" to={`/app/crm/deals/${deal.id}`}>{deal.title}</Link></p><p className="mt-1 text-xs text-muted-foreground">{deal.description || "—"}</p></td>{visibleColumns.includes("account_id") && <td className="px-3 py-3">{deal.account_name ?? "Account"}</td>}{visibleColumns.includes("stage_id") && <td className="px-3 py-3"><Badge variant={stage?.is_won ? "default" : stage?.is_lost ? "destructive" : "secondary"}>{stage?.name ?? "Unknown"}</Badge></td>}{visibleColumns.includes("amount") && <td className="px-3 py-3 font-medium tabular-nums">{money(Number(deal.amount), deal.currency)}</td>}{visibleColumns.includes("owner_id") && <td className="px-3 py-3">{memberNames.get(deal.owner_id) ?? (deal.owner_id === user?.id ? "Me" : "Owner")}</td>}{visibleColumns.includes("expected_close_date") && <td className="px-3 py-3">{dateLabel(deal.expected_close_date)}</td>}{visibleColumns.includes("created_at") && <td className="px-3 py-3">{dateLabel(deal.created_at)}</td>}<td className="px-3 py-3"><div className="flex justify-end gap-1">{canEdit && <Button size="sm" variant="outline" onClick={() => openEdit(deal)}>Edit</Button>}<Button size="sm" variant="ghost" onClick={() => setExpandedHistory((value) => value === deal.id ? null : deal.id)}><History className="h-4 w-4" /></Button></div>{expandedHistory === deal.id && renderHistory()}</td></tr>; })}</tbody></table></div><CrmPagination page={dealPage} pageSize={dealPageSize} totalCount={totalFilteredDeals} onPageChange={setDealPage} onPageSizeChange={(size) => { setDealPageSize(size); setDealPage(1); }} /></>}
        </CardContent>
      </Card>

      <Card><CardHeader><CardTitle>Salesperson performance</CardTitle><CardDescription>RLS-aware totals grouped by deal owner and currency for the selected pipeline.</CardDescription></CardHeader><CardContent>
        {ownerPerformance.length === 0 ? <p className="py-5 text-sm text-muted-foreground">Sales performance will appear when deals are assigned to team members.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-3 py-3">Owner</th><th className="px-3 py-3">Deals</th><th className="px-3 py-3">Open value</th><th className="px-3 py-3">Won value</th><th className="px-3 py-3">Lost value</th><th className="px-3 py-3">Win rate</th></tr></thead><tbody>{ownerPerformance.map(([ownerId, stats]) => <tr key={ownerId} className="border-b last:border-0"><td className="px-3 py-3 font-medium">{memberNames.get(ownerId) ?? (ownerId === user?.id ? "Me" : "Team member")}</td><td className="px-3 py-3 tabular-nums">{stats.count}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.open)}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.won)}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.lost)}</td><td className="px-3 py-3 tabular-nums">{stats.wonCount + stats.lostCount ? `${Math.round(stats.wonCount / (stats.wonCount + stats.lostCount) * 100)}%` : "—"}</td></tr>)}</tbody></table></div>}
      </CardContent></Card>
        </div>
      </div>
      <p className="text-xs text-muted-foreground"><Clock3 className="mr-1 inline h-3.5 w-3.5" />Forecast values are grouped by currency; no foreign-exchange conversion is applied. Counts and sums respect the viewer's CRM row-level access.</p>
    </main>

    <CrmStageTransitionDialog
      pending={pendingTransition}
      isPending={moveDeal.isPending}
      onOpenChange={(open) => { if (!open && !moveDeal.isPending) setPendingTransition(null); }}
      onEditDeal={(deal) => { setPendingTransition(null); openEdit(deal); }}
      onConfirm={(reason, keys) => void confirmStageTransition(reason, keys)}
    />

    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>{editingDeal ? "Edit deal" : "Create deal"}</DialogTitle><DialogDescription>Keep the opportunity connected to its customer account and sales owner.</DialogDescription></DialogHeader>
      <form className="flex flex-col gap-4" onSubmit={(event) => void submitDeal(event)}><div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="crm-deal-title">Deal name *</Label><Input id="crm-deal-title" value={draft.title} onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))} required maxLength={180} placeholder="e.g. Annual safety equipment supply" /></div>
        {!editingDeal && <><div className="flex flex-col gap-2"><Label>Pipeline *</Label><Select value={draft.pipeline_id} onValueChange={(value) => { const nextStage = stages.filter((stage) => stage.pipeline_id === value).sort((a, b) => a.position - b.position).find((stage) => !stage.is_won && !stage.is_lost); setDraft((current) => ({ ...current, pipeline_id: value, stage_id: nextStage?.id ?? "" })); }}><SelectTrigger><SelectValue placeholder="Choose pipeline" /></SelectTrigger><SelectContent>{pipelines.map((pipeline) => <SelectItem key={pipeline.id} value={pipeline.id}>{pipeline.name}</SelectItem>)}</SelectContent></Select></div><div className="flex flex-col gap-2"><Label>Initial stage *</Label><Select value={draft.stage_id} onValueChange={(value) => setDraft((current) => ({ ...current, stage_id: value }))}><SelectTrigger><SelectValue placeholder="Choose stage" /></SelectTrigger><SelectContent>{stages.filter((stage) => stage.pipeline_id === draft.pipeline_id && !stage.is_won && !stage.is_lost).map((stage) => <SelectItem key={stage.id} value={stage.id}>{stage.name}</SelectItem>)}</SelectContent></Select></div></>}
        <div className="flex flex-col gap-2"><Label>Customer account *</Label><CrmAsyncRecordSelect recordType="customer" value={draft.account_id} onValueChange={(value) => setDraft((current) => ({ ...current, account_id: value, contact_id: "" }))} placeholder="Search customer accounts" /></div>
        <div className="flex flex-col gap-2"><Label>Primary contact</Label><CrmAsyncRecordSelect recordType="contact" value={draft.contact_id} onValueChange={(value) => setDraft((current) => ({ ...current, contact_id: value }))} customerId={draft.account_id} disabled={!draft.account_id} placeholder="Search account contacts" /></div>
        <div className="flex flex-col gap-2"><Label>Deal amount *</Label><Input type="number" min="0" step="0.01" value={draft.amount} onChange={(event) => setDraft((current) => ({ ...current, amount: event.target.value }))} required /></div>
        <div className="flex flex-col gap-2"><Label>Currency *</Label><Input value={draft.currency} onChange={(event) => setDraft((current) => ({ ...current, currency: event.target.value.toUpperCase().slice(0, 3) }))} maxLength={3} minLength={3} required /></div>
        <div className="flex flex-col gap-2"><Label>Expected close date</Label><Input type="date" value={draft.expected_close_date} onChange={(event) => setDraft((current) => ({ ...current, expected_close_date: event.target.value }))} /></div>
        <div className="flex flex-col gap-2"><Label>Deal owner *</Label>{canAssignDeals ? <Select value={draft.owner_id} onValueChange={(value) => setDraft((current) => ({ ...current, owner_id: value }))}><SelectTrigger><SelectValue placeholder="Choose owner" /></SelectTrigger><SelectContent>{(assignmentTargets.data ?? []).map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>)}</SelectContent></Select> : <Input readOnly value={draft.owner_id === user?.id ? "Me" : memberNames.get(draft.owner_id) ?? "Deal owner"} aria-label="Deal owner" />}</div>
        <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="crm-deal-description">Description / next step</Label><Textarea id="crm-deal-description" value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} rows={3} maxLength={5000} placeholder="Add context, requirements or the next action." /></div>
      </div><DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{editingDeal ? "Save changes" : "Create deal"}</Button></DialogFooter></form>
    </DialogContent></Dialog>
  </div>;
}
