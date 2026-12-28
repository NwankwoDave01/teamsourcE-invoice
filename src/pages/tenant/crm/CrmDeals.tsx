import { Fragment, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { Activity, ArrowDownUp, BarChart3, ChevronDown, Loader2, Plus, Target } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmDeleteRecordsDialog } from "@/components/crm/CrmDeleteRecordsDialog";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmAsyncRecordSelect } from "@/components/crm/CrmAsyncRecordSelect";
import { CrmDealsBoard } from "@/components/crm/CrmDealsBoard";
import { CrmPipelineExperienceControls } from "@/components/crm/CrmPipelineExperienceControls";
import { customFieldsSaveError, useCrmCustomFieldsForm } from "@/hooks/useCrmCustomFieldsForm";
import { CrmStageTransitionDialog } from "@/components/crm/CrmStageTransitionDialog";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { CrmActivityMarker } from "@/components/crm/CrmActivityMarker";
import { CrmEditableCell, type CrmCellEdit } from "@/components/crm/CrmEditableCell";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { CrmChartView } from "@/components/crm/views/CrmChartView";
import { CrmSortHeader } from "@/components/crm/views/CrmSortHeader";
import { CrmSplitView } from "@/components/crm/views/CrmSplitView";
import { CrmTableView, type CrmTableColumn } from "@/components/crm/views/CrmTableView";
import { CrmViewSwitcher } from "@/components/crm/views/CrmViewSwitcher";
import { DealPreview } from "@/components/crm/CrmRecordPreviews";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useTeam } from "@/hooks/useCompanyData";
import { useCrmCustomColumns } from "@/hooks/useCrmCustomFields";
import { customColumnKey } from "@/lib/crm/customFields";
import { useDealPlacements } from "@/hooks/useDealPlacements";
import { useCrmGrouping, useCrmListView } from "@/hooks/useCrmListView";
import { useCrmDealsPage, useCrmGroupCounts } from "@/hooks/useCrmPagedLists";
import { useCrmDealDetail } from "@/hooks/useCrmRecordDetails";
import { useCrmDealDateMetrics, useCrmDealPipelineMetrics } from "@/hooks/useCrmMetrics";
import { useCreateCrmDeal, useCrmDealStageHistory, useCrmPipelines, useCrmPipelineStages, useMoveCrmDealStage, useUpdateCrmDeal, useCrmDealStageAgeingMetrics, useCrmPipelineBoardPreferences, useCrmPipelineStageRequirements } from "@/hooks/useCrmDeals";
import { useBulkAssignCrmDeals, useBulkMoveCrmDealsStage } from "@/hooks/useCrmBulkActions";
import type { CrmDealSearchRow, CrmDealStageHistory, CrmPipeline, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import type { TeamMember } from "@/lib/tenantAdmin";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";
import { ownerGroups, withGroupFilter, type CrmGrouping } from "@/lib/crm/listViews";
import { isRowClick } from "@/lib/crm/rowClick";
import { celebrate } from "@/lib/crm/boardMotion";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { DEFAULT_CRM_BOARD_CARD_FIELDS, formatStageAge, getMissingStageRequiredFields, type CrmBoardCardField, type CrmPipelineStageRequirement } from "@/lib/crm/pipelineExperience";

const emptyHistory: CrmDealStageHistory[] = [];
const emptyPipelines: CrmPipeline[] = [];
const emptyStages: CrmPipelineStage[] = [];
const emptyMembers: TeamMember[] = [];
const emptyDeals: CrmDealSearchRow[] = [];
const noun = { one: "deal", many: "deals" };
type MoneyItem = { amount: number; currency: string };
type OwnerMetric = { count: number; wonCount: number; lostCount: number; open: MoneyItem[]; won: MoneyItem[]; lost: MoneyItem[] };

type DealDraft = {
  title: string; pipeline_id: string; stage_id: string; account_id: string; contact_id: string;
  description: string; amount: string; currency: string; owner_id: string; expected_close_date: string;
};
function blankDraft(userId = ""): DealDraft {
  return { title: "", pipeline_id: "", stage_id: "", account_id: "", contact_id: "", description: "", amount: "0", currency: "NGN", owner_id: userId, expected_close_date: "" };
}
const money = (amount: number, currency: string) => formatCurrency(Number(amount) || 0, currency, 0);
function currencyTotals(items: MoneyItem[]) {
  const totals = new Map<string, number>();
  for (const item of items) totals.set(item.currency, (totals.get(item.currency) ?? 0) + Number(item.amount || 0));
  return totals.size ? [...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => money(amount, currency)).join(" · ") : money(0, "NGN");
}
function initialsOf(name: string) {
  return name.split(/\s+/).filter((part) => /^[\p{L}\p{N}]/u.test(part)).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
}
/** Leaves the year out when it is this year or the date is close, so it fits on a card. */
function shortDate(value: string) {
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  const near = Math.abs(parsed.getTime() - Date.now()) < 180 * 86_400_000 || parsed.getFullYear() === new Date().getFullYear();
  return format(parsed, near ? "d MMM" : "d MMM yyyy");
}
function dateLabel(value: string | null) {
  if (!value) return "No close date";
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? "No close date" : format(parsed, "MMM d, yyyy");
}

type DealCell = "title" | "amount" | "stage_id" | "owner_id" | "expected_close_date";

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
  const canDelete = Boolean(crmAccess.data?.canCustomize);
  const canManagePipelines = Boolean(crmAccess.data?.canManagePipelines);
  const canCreate = isAdmin || isStaff || crmAdmin || salesManager || salesRep;
  const [view, setView] = useCrmListView("deals", "kanban");
  const showsPage = view === "list" || view === "table" || view === "split";
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.deals.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("deals"));
  const [dealPage, setDealPage] = useState(1);
  const [dealPageSize, setDealPageSize] = useState(25);
  const [selectedDealIds, setSelectedDealIds] = useState<string[]>([]);
  const [bulkDealOwner, setBulkDealOwner] = useState("");
  const [bulkDealStageId, setBulkDealStageId] = useState("");
  const [deleting, setDeleting] = useState<{ ids: string[]; name: string } | null>(null);

  const pipelinesQuery = useCrmPipelines();
  const stagesQuery = useCrmPipelineStages();
  const teamQuery = useTeam();
  const createDeal = useCreateCrmDeal();
  const updateDeal = useUpdateCrmDeal();
  const queryClient = useQueryClient();
  const { placed, flights, place, settle, putBack } = useDealPlacements();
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

  const dealsQuery = useCrmDealsPage(activePipelineId || undefined, { search, filters, sort, page: dealPage, pageSize: dealPageSize, enabled: showsPage });
  const pipelineMetricsQuery = useCrmDealPipelineMetrics(activePipelineId || undefined);
  const dateMetricsQuery = useCrmDealDateMetrics(activePipelineId || undefined, openStageIds);
  const [insightsOpen, setInsightsOpen] = useState(false);
  // Board cards load per stage, so keep the clicked card and refresh it from the deal itself.
  const [previewSnapshot, setPreviewSnapshot] = useState<CrmDealSearchRow | null>(null);
  const previewDetailQuery = useCrmDealDetail(previewSnapshot?.id);
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null);
  const historyQuery = useCrmDealStageHistory(expandedHistory ?? undefined);
  const history = historyQuery.data ?? emptyHistory;

  const deals = dealsQuery.data?.rows ?? emptyDeals;
  const openDeal = view === "split" ? deals.find((deal) => deal.id === previewSnapshot?.id) ?? deals[0] : previewSnapshot;
  const previewDeal = openDeal && (previewDetailQuery.data?.id === openDeal.id ? previewDetailQuery.data : openDeal);
  const dealIds = useMemo(() => deals.map((deal) => deal.id), [deals]);
  const customColumns = useCrmCustomColumns("deals", dealIds, visibleColumns, view === "table");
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
  const stageNames = useMemo(() => new Map(stages.map((stage) => [stage.id, stage.name])), [stages]);
  const memberNames = useMemo(() => new Map(allMembers.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [allMembers]);
  const dynamicOptions = useMemo(() => ({
    pipelines: pipelines.map((pipeline) => ({ value: pipeline.id, label: pipeline.name })),
    stages: activeStages.map((stage) => ({ value: stage.id, label: stage.name })),
    users: [
      ...members.map((member) => ({ value: member.user_id, label: member.display_name || member.email || "Team member" })),
      ...(!canAssignDeals && user ? [{ value: user.id, label: "Me" }] : []),
    ],
  }), [pipelines, activeStages, members, canAssignDeals, user]);

  const groupings: CrmGrouping[] = [
    { key: "stage_id", label: "Stage", groups: activeStages.map((stage) => ({ value: stage.id, label: stage.name })) },
    { key: "owner_id", label: "Owner", groups: ownerGroups(dynamicOptions.users.map((person) => person.value === user?.id ? { ...person, label: "Me" } : person), (assignmentTargets.data ?? []).map((target) => ({ value: target.user_id, label: target.user_id === user?.id ? "Me" : target.display_name || "Team member" }))) },
    { key: "currency", label: "Currency", groups: ["NGN", "USD", "GBP", "EUR"].map((currency) => ({ value: currency, label: currency })) },
  ];
  const { grouping, setGrouping } = useCrmGrouping("deals", groupings);
  const groupCounts = useCrmGroupCounts("deals", {
    search, filters, column: grouping.key, values: grouping.groups.map((group) => group.value),
    where: { pipeline_id: activePipelineId },
    enabled: view === "chart" && Boolean(activePipelineId),
  });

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
    const values = new Map<string, { dealCount: number; averageAgeDays: number | null; valueByCurrency: Array<{ currency: string; amount: number }> }>();
    for (const stage of activeStages) {
      const rows = metricRows.filter((row) => row.stage_id === stage.id);
      const totals = new Map<string, number>();
      for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + Number(row.total_amount || 0));
      const age = ageMetricsByStage.get(stage.id);
      values.set(stage.id, {
        dealCount: rows.reduce((sum, row) => sum + Number(row.deal_count || 0), 0),
        averageAgeDays: age ? Number(age.average_age_days) : null,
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
  // Set once a new deal exists, so saving again updates it instead of adding a second one.
  const [savedDealId, setSavedDealId] = useState<string>();
  const [customFieldsError, setCustomFieldsError] = useState<string | null>(null);
  const customFields = useCrmCustomFieldsForm({ moduleKey: "deals", open: dialogOpen, recordId: editingDeal?.id });
  useEffect(() => {
    if (!dialogOpen) return;
    setSavedDealId(undefined);
    setCustomFieldsError(null);
  }, [dialogOpen, editingDeal?.id]);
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
    const customProblem = customFields.validate();
    setCustomFieldsError(customProblem);
    if (customProblem) return;
    const payload = {
      account_id: draft.account_id, contact_id: draft.contact_id || null, title: draft.title.trim(),
      description: draft.description.trim() || null, amount, currency: draft.currency.trim().toUpperCase(),
      expected_close_date: draft.expected_close_date || null,
    };
    try {
      let recordId = savedDealId ?? editingDeal?.id;
      if (recordId) {
        await updateDeal.mutateAsync({ id: recordId, ...payload, ...(canAssignDeals ? { owner_id: draft.owner_id } : {}) });
        toast.success("Deal updated");
      } else {
        const created = await createDeal.mutateAsync({ ...payload, pipeline_id: draft.pipeline_id, stage_id: draft.stage_id, owner_id: canAssignDeals ? draft.owner_id : user?.id ?? draft.owner_id });
        recordId = created.id;
        setSavedDealId(recordId);
        toast.success("Deal created");
      }
      try {
        await customFields.save(recordId);
      } catch (error) {
        setCustomFieldsError(customFieldsSaveError("deal", error));
        return;
      }
      setDialogOpen(false);
    } catch (error) {
      toast.error(editingDeal ? "Deal could not be updated" : "Deal could not be created", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  const stageMoveReady = () => {
    if (!stageRequirementsQuery.isLoading && !stageRequirementsQuery.isError) return true;
    toast.error("Stage requirements are not available yet", { description: "Reload the pipeline and try again." });
    return false;
  };

  /** Saves the move. The board keeps showing the deal in its new stage until the fresh figures are in. */
  const saveStageMove = async (dealId: string, target: CrmPipelineStage, deal?: CrmDealSearchRow, confirmed?: { reason?: string; completedChecklistKeys?: string[] }) => {
    await moveDeal.mutateAsync({ dealId, stageId: target.id, ...confirmed });
    if (target.is_won) {
      celebrate(document.querySelector(`[data-stage-id="${target.id}"]`));
      toast.success(deal ? `Deal won: ${deal.title}` : "Deal won", deal && { description: `${money(Number(deal.amount), deal.currency)} from ${deal.account_name ?? "this customer"}` });
    } else {
      toast.success(deal ? `${deal.title} moved to ${target.name}` : "Deal stage updated");
    }
    // The move has already asked for these again, so this waits for them without a second request.
    void Promise.all(["crm-deals", "crm-deal-pipeline-metrics", "crm-deal-stage-ageing-metrics"].map((key) =>
      queryClient.invalidateQueries({ queryKey: [key, companyId] }, { cancelRefetch: false }))).finally(() => settle(dealId));
  };

  /** `deal` is given when the board shows the card, so it can move at once and return if the move fails. */
  const moveToStage = async (dealId: string, stageId: string, deal?: CrmDealSearchRow) => {
    const target = stageById.get(stageId);
    if (!target || !companyId || !stageMoveReady()) return;
    if (deal) place(deal, stageId);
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
        if (deal) putBack(deal);
        toast.error("Stage transition could not be prepared", { description: error instanceof Error ? error.message : "Try again." });
      }
      return;
    }
    try {
      await saveStageMove(dealId, target, deal);
    } catch (error) {
      if (deal) putBack(deal);
      toast.error("Deal stage could not be updated", { description: error instanceof Error ? error.message : "Check your permissions." });
    }
  };

  const moveOnBoard = (deal: CrmDealSearchRow, stageId: string) => {
    if (!stageMoveReady()) return false;
    void moveToStage(deal.id, stageId, deal);
    return true;
  };

  const cancelStageTransition = () => {
    if (pendingTransition && placed[pendingTransition.deal.id]) putBack(placed[pendingTransition.deal.id].deal);
    setPendingTransition(null);
  };

  const confirmStageTransition = async (reason: string, completedChecklistKeys: string[]) => {
    if (!pendingTransition) return;
    const missingFields = getMissingStageRequiredFields(pendingTransition.deal, pendingTransition.requirements?.required_fields ?? []);
    if (missingFields.length > 0) {
      toast.error("Complete the required deal fields first", { description: missingFields.join(", ") });
      return;
    }
    try {
      await saveStageMove(pendingTransition.deal.id, pendingTransition.stage, pendingTransition.deal, { reason: reason || undefined, completedChecklistKeys });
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

  const canEditDeal = (deal: CrmDealSearchRow) => isAdmin || crmAdmin || salesManager || ((isStaff || salesRep) && deal.owner_id === user?.id);
  const isClosed = (deal: CrmDealSearchRow) => { const stage = stageById.get(deal.stage_id); return Boolean(stage?.is_won || stage?.is_lost); };
  const ownerName = (id: string) => memberNames.get(id) ?? (id === user?.id ? "Me" : "Owner");

  const cellEdit = (field: DealCell, deal: CrmDealSearchRow): CrmCellEdit | null => {
    if (!canEditDeal(deal)) return null;
    const save = (patch: Omit<Parameters<typeof updateDeal.mutateAsync>[0], "id">) => updateDeal.mutateAsync({ id: deal.id, ...patch });
    switch (field) {
      case "title": return { type: "text", label: "deal name", minLength: 2, maxLength: 180, required: true, value: deal.title, save: (value) => save({ title: value }) };
      case "amount": return { type: "number", label: `amount in ${deal.currency}`, min: 0, required: true, value: String(deal.amount), save: (value) => save({ amount: Number(value) }) };
      case "expected_close_date": return { type: "date", label: "expected close date", value: deal.expected_close_date ?? "", save: (value) => save({ expected_close_date: value || null }) };
      // Goes through the usual stage change, which asks for a reason or checklist where one is required.
      case "stage_id": return { type: "select", label: "stage", value: deal.stage_id, options: activeStages.map((stage) => ({ value: stage.id, label: stage.name })), save: (value) => moveToStage(deal.id, value) };
      case "owner_id": return canAssignDeals ? {
        type: "select", label: "owner", value: deal.owner_id,
        options: (assignmentTargets.data ?? []).map((target) => ({ value: target.user_id, label: target.user_id === user?.id ? "Me" : target.display_name || "Team member" })),
        save: (value) => save({ owner_id: value }),
      } : null;
    }
  };
  const customEdit = (deal: CrmDealSearchRow, field: Parameters<typeof customColumns.edit>[1]) => canEditDeal(deal) ? customColumns.edit(deal.id, field) : null;

  const renderDealMenu = (deal: CrmDealSearchRow) => (
    <CrmRowMenu label={deal.title}>
      <DropdownMenuItem onClick={() => setPreviewSnapshot(deal)}>Preview</DropdownMenuItem>
      <DropdownMenuItem asChild><Link to={`/app/crm/deals/${deal.id}`}>Open full record</Link></DropdownMenuItem>
      {canEditDeal(deal) && <DropdownMenuItem onClick={() => openEdit(deal)}>Edit</DropdownMenuItem>}
      {canEditDeal(deal) && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Move to stage</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {stages.filter((item) => item.pipeline_id === deal.pipeline_id).map((item) => (
              <DropdownMenuItem key={item.id} disabled={item.id === deal.stage_id} onClick={() => void moveToStage(deal.id, item.id, view === "kanban" ? deal : undefined)}>{item.name}</DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuItem onClick={() => setExpandedHistory((value) => value === deal.id ? null : deal.id)}>{expandedHistory === deal.id ? "Hide stage history" : "Stage history"}</DropdownMenuItem>
      {canDelete && <>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting({ ids: [deal.id], name: deal.title })}>Delete</DropdownMenuItem>
      </>}
    </CrmRowMenu>
  );

  const renderDealCard = (deal: CrmDealSearchRow) => {
    const show = (field: CrmBoardCardField) => boardFields.includes(field);
    const dates = [
      show("expected_close_date") ? deal.expected_close_date ? `Closes ${shortDate(deal.expected_close_date)}` : "No close date" : null,
      show("created_at") ? `Created ${shortDate(deal.created_at)}` : null,
    ].filter(Boolean).join(" · ");
    const owner = ownerName(deal.owner_id);
    return (
      <div
        onClick={(event) => { if (isRowClick(event)) setPreviewSnapshot(deal); }}
        data-state={previewSnapshot?.id === deal.id ? "selected" : undefined}
        className="min-w-0 rounded-[inherit] p-3 data-[state=selected]:ring-2 data-[state=selected]:ring-primary"
      >
        <div className="flex items-start gap-2.5">
          {show("account_name") && <span aria-hidden="true" className="board-card-tag flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold">{initialsOf(deal.account_name ?? "Customer account")}</span>}
          <div className="min-w-0 flex-1">
            <Link draggable={false} className="block break-words text-sm font-semibold leading-snug hover:text-primary hover:underline" to={`/app/crm/deals/${deal.id}`}>{deal.title}</Link>
            {show("account_name") && <p className="truncate text-xs text-muted-foreground">{deal.account_name ?? "Customer account"}</p>}
            {show("contact_name") && <p className="truncate text-xs text-muted-foreground">{deal.contact_name ?? "No primary contact"}</p>}
          </div>
          <div className="-mr-1.5 -mt-1.5">{renderDealMenu(deal)}</div>
        </div>
        {show("description") && deal.description && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{deal.description}</p>}
        {show("amount") && <p className="mt-2 text-base font-semibold tabular-nums">{money(Number(deal.amount), deal.currency)}</p>}
        {(show("owner_id") || dates) && (
          <div className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
            {show("owner_id") && <span className="board-card-tag flex h-6 shrink-0 items-center rounded-full px-2 font-medium" title={`Owner: ${owner}`}><span className="sr-only">Owner: </span><span className="max-w-24 truncate">{owner}</span></span>}
            {dates && <span className="min-w-0">{dates}</span>}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t pt-2 empty:hidden">
          {!isClosed(deal) && <CrmActivityMarker summary={deal} />}
          {show("stage_age_days") && <span className="text-xs text-muted-foreground">{formatStageAge(deal.stage_age_days)}</span>}
        </div>
        {expandedHistory === deal.id && renderHistory()}
      </div>
    );
  };


  const loading = pipelinesQuery.isLoading || stagesQuery.isLoading || pipelineMetricsQuery.isLoading || dateMetricsQuery.isLoading || boardPreferencesQuery.isLoading || stageRequirementsQuery.isLoading || stageAgeingQuery.isLoading || (showsPage && dealsQuery.isLoading);
  const failed = pipelinesQuery.isError || stagesQuery.isError || pipelineMetricsQuery.isError || dateMetricsQuery.isError || boardPreferencesQuery.isError || stageRequirementsQuery.isError || stageAgeingQuery.isError || (showsPage && dealsQuery.isError);
  // Figures that failed to load stay blank rather than reading as zero.
  const metricsReady = Boolean(pipelineMetricsQuery.data && dateMetricsQuery.data);
  const retryAll = () => {
    for (const query of [pipelinesQuery, stagesQuery, pipelineMetricsQuery, dateMetricsQuery, boardPreferencesQuery, stageRequirementsQuery, stageAgeingQuery]) if (query.isError) void query.refetch();
    if (showsPage && dealsQuery.isError) void dealsQuery.refetch();
  };
  const saving = createDeal.isPending || updateDeal.isPending;

  const empty = (
    <CrmListEmpty
      icon={Activity}
      noun="deals"
      filtered={search.trim().length > 0 || countFilterConditions(filters) > 0}
      description="Create a deal to start tracking sales opportunities."
      onClear={() => { setSearch(""); setFilters(createEmptyFilterConfig()); setDealPage(1); }}
      action={canCreate ? <Button size="sm" onClick={openCreate}><Plus className="mr-1 h-4 w-4" />Create first deal</Button> : undefined}
    />
  );
  const onSort = (next: CrmSortConfig) => { setSort(next); setDealPage(1); };
  const tableColumns: Array<CrmTableColumn<CrmDealSearchRow>> = [
    { key: "amount", label: "Amount", sortField: "amount", align: "right", edit: (deal) => cellEdit("amount", deal), cell: (deal) => money(Number(deal.amount), deal.currency) },
    { key: "stage", label: "Stage", edit: (deal) => cellEdit("stage_id", deal), cell: (deal) => { const stage = stageById.get(deal.stage_id); return <Badge variant={stage?.is_won ? "default" : stage?.is_lost ? "destructive" : "secondary"}>{stage?.name ?? "Unknown"}</Badge>; } },
    { key: "account", label: "Account", sortField: "account_name", cell: (deal) => deal.account_name },
    { key: "contact", label: "Contact", cell: (deal) => deal.contact_name },
    { key: "owner_id", label: "Owner", edit: (deal) => cellEdit("owner_id", deal), cell: (deal) => ownerName(deal.owner_id) },
    { key: "expected_close_date", label: "Expected close", sortField: "expected_close_date", edit: (deal) => cellEdit("expected_close_date", deal), cell: (deal) => deal.expected_close_date && dateLabel(deal.expected_close_date) },
    { key: "next", label: "Next activity", cell: (deal) => isClosed(deal) ? null : <CrmActivityMarker summary={deal} /> },
    { key: "description", label: "Description", cell: (deal) => deal.description },
    { key: "created_at", label: "Created", sortField: "created_at", cell: (deal) => format(new Date(deal.created_at), "MMM d, yyyy") },
    ...customColumns.visible.map((field) => ({ key: field.id, label: field.label, sortField: customColumnKey(field.field_key), edit: (deal: CrmDealSearchRow) => customEdit(deal, field), cell: (deal: CrmDealSearchRow) => customColumns.cell(deal.id, field) })),
  ];
  const preview = previewDeal && (
    <DealPreview
      key={previewDeal.id}
      deal={previewDeal}
      amount={money(Number(previewDeal.amount), previewDeal.currency)}
      closeDate={dateLabel(previewDeal.expected_close_date)}
      stageName={stageById.get(previewDeal.stage_id)?.name ?? "Unknown stage"}
      stageNames={stageNames}
      ownerName={ownerName(previewDeal.owner_id)}
      canComplete={canEditDeal(previewDeal)}
      onClose={() => setPreviewSnapshot(null)}
      actions={canEditDeal(previewDeal) ? <Button size="sm" variant="outline" className="h-8" onClick={() => openEdit(previewDeal)}>Edit</Button> : undefined}
    />
  );

  const createAction = canCreate ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Create deal</Button> : undefined;

  return <div>
    <PageHeader title="Deals" description="Move opportunities through your pipeline and see what needs attention." actionsInToolbar actions={createAction} />
    <CrmNavigation />
    <CrmListMain listKey={`deals-${view}`} openFrom={view === "list" ? 1536 : Infinity}
      before={<>
      {failed && <RefreshFailedNotice subject="some deal information" onRetry={retryAll} />}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Select value={activePipelineId} onValueChange={setSelectedPipelineId}><SelectTrigger className="h-9 w-[170px] text-left font-medium" aria-label="Pipeline"><SelectValue placeholder="Choose pipeline" /></SelectTrigger><SelectContent>{pipelines.map((pipeline) => <SelectItem key={pipeline.id} value={pipeline.id}>{pipeline.name}</SelectItem>)}</SelectContent></Select>
        <dl aria-label="Pipeline summary" className="flex flex-wrap items-center gap-x-3 min-[1400px]:gap-x-4 gap-y-1 text-sm">
          {[
            { label: "Open", value: pipelineValueLabel, note: `${openDealCount} ${openDealCount === 1 ? "deal" : "deals"}` },
            { label: "Forecast", value: weightedForecastLabel, title: "Open value multiplied by how likely each stage is to close" },
            { label: "Win rate", value: winRateLabel, title: closedDeals ? `${wonDealCount} won of ${closedDeals} closed` : "No closed deals yet" },
            { label: "Past close", value: String(dateMetrics.overdue), title: "Open deals past their expected close date", alert: dateMetrics.overdue > 0 },
          ].map((item) => (
            <div key={item.label} className="flex items-baseline gap-1.5" title={item.title}>
              <dt className="text-muted-foreground">{item.label}</dt>
              <dd className={cn("font-semibold tabular-nums", item.alert && "text-destructive")}>{metricsReady ? item.value : "—"}{metricsReady && item.note && <span className="ml-1.5 hidden min-[1400px]:inline font-normal text-muted-foreground">{item.note}</span>}</dd>
            </div>
          ))}
        </dl>
        <div className="flex items-center gap-2 md:ml-auto">
          <Button type="button" size="sm" variant="ghost" className="h-9" aria-expanded={insightsOpen} aria-controls="deal-insights" onClick={() => setInsightsOpen((value) => !value)}>
            <BarChart3 className="mr-1.5 h-4 w-4" />Insights<ChevronDown className={cn("ml-1 h-3.5 w-3.5 transition-transform", insightsOpen && "rotate-180")} />
          </Button>
          {activePipelineId && <CrmPipelineExperienceControls key={activePipelineId} asMenu pipelineId={activePipelineId} stages={activeStages} canManage={canManagePipelines} showBoardFields={view === "kanban"} />}
        </div>
      </div>

      {insightsOpen && (
        <section id="deal-insights" aria-label="Pipeline insights" className="grid gap-3 lg:grid-cols-3">
          <Card><CardHeader className="pb-3"><CardTitle className="text-base">Results</CardTitle></CardHeader><CardContent>
            <dl className="space-y-2.5 text-sm">
              {[
                { label: "Won", value: wonValueLabel, note: `${wonDealCount} deals` },
                { label: "Lost", value: lostValueLabel, note: `${lostDealCount} deals` },
                { label: "Closing in 30 days", value: String(dateMetrics.closeSoon), note: "open deals" },
              ].map((item) => <div key={item.label} className="flex items-baseline justify-between gap-3"><dt className="text-muted-foreground">{item.label}</dt><dd className="text-right font-semibold tabular-nums">{metricsReady ? item.value : "—"} <span className="font-normal text-muted-foreground">{item.note}</span></dd></div>)}
            </dl>
          </CardContent></Card>
          <Card className="lg:col-span-2"><CardHeader className="pb-3"><CardTitle className="text-base">Stage distribution</CardTitle><CardDescription>Every deal in this pipeline, whatever you filter below.</CardDescription></CardHeader><CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {activeStages.map((stage) => { const count = stageCounts.get(stage.id) ?? 0; const share = pipelineDealCount ? Math.round(count / pipelineDealCount * 100) : 0; return <div key={stage.id} className="flex flex-col gap-2"><div className="flex items-center justify-between gap-2 text-sm"><span className="font-medium">{stage.name}</span><span className="text-muted-foreground tabular-nums">{count} · {share}%</span></div><div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${stage.name} deal distribution`} aria-valuenow={count} aria-valuemin={0} aria-valuemax={Math.max(pipelineDealCount, 1)}><div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} /></div></div>; })}
          </CardContent></Card>
          <Card className="lg:col-span-3"><CardHeader className="pb-3"><CardTitle className="text-base">Salesperson performance</CardTitle><CardDescription>Totals by deal owner for this pipeline. Currencies are never combined.</CardDescription></CardHeader><CardContent>
        {ownerPerformance.length === 0 ? <p className="py-5 text-sm text-muted-foreground">Sales performance will appear when deals are assigned to team members.</p> : <div className="relative overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-3 py-3">Owner</th><th className="px-3 py-3">Deals</th><th className="px-3 py-3">Open value</th><th className="px-3 py-3">Won value</th><th className="px-3 py-3">Lost value</th><th className="px-3 py-3">Win rate</th></tr></thead><tbody>{ownerPerformance.map(([ownerId, stats]) => <tr key={ownerId} className="border-b last:border-0"><td className="px-3 py-3 font-medium">{memberNames.get(ownerId) ?? (ownerId === user?.id ? "Me" : "Team member")}</td><td className="px-3 py-3 tabular-nums">{stats.count}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.open)}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.won)}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.lost)}</td><td className="px-3 py-3 tabular-nums">{stats.wonCount + stats.lostCount ? `${Math.round(stats.wonCount / (stats.wonCount + stats.lostCount) * 100)}%` : "—"}</td></tr>)}</tbody></table></div>}
          </CardContent></Card>
        </section>
      )}

      </>}
      toolbar={
      <CrmSavedViewsToolbar moduleKey="deals" action={createAction} search={search} onSearchChange={(value) => { setSearch(value); setDealPage(1); }} searchPlaceholder="Filter deals…" filters={filters} onFiltersChange={(value) => { setFilters(value); setDealPage(1); }} sort={sort} onSortChange={(value) => { setSort(value); setDealPage(1); }} visibleColumns={visibleColumns} onVisibleColumnsChange={setVisibleColumns} customColumns={customColumns.columns} showColumnSelector={view === "list"} showSort={view !== "chart"} exportWhere={activePipelineId ? { pipeline_id: activePipelineId } : undefined} dynamicOptions={dynamicOptions}>
        <CrmViewSwitcher value={view} onChange={(next) => { setView(next); setPreviewSnapshot(null); }} />
      </CrmSavedViewsToolbar>
      }
    >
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
         {canDelete && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleting({ ids: selectedDealIds, name: selectedDealIds.length === 1 ? "1 deal" : `${selectedDealIds.length} deals` })}>Delete</Button>}
         <Button size="sm" variant="ghost" onClick={() => setSelectedDealIds([])}>Clear selection</Button>
         <span className="w-full text-xs text-muted-foreground">Batch stage changes support ordinary open stages only. Won/Lost stages and stages with required fields or checklists must be completed one deal at a time.</span>
       </Card>}

      {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading deals</div>
        : !activePipeline ? (failed
          ? <Card><LoadError subject="your pipelines" onRetry={retryAll} /></Card>
          : <Card className="py-12 text-center"><Target className="mx-auto h-8 w-8 text-muted-foreground" /><h2 className="mt-3 font-medium">No sales pipeline yet</h2><p className="mt-1 text-sm text-muted-foreground">{canManagePipelines ? <>Set up your stages in <Link className="text-primary hover:underline" to="/app/crm/pipelines">Pipelines</Link> to start tracking deals.</> : "Ask your administrator to set one up."}</p></Card>)
        : view === "kanban" ? (
          <CrmDealsBoard
            key={activePipelineId}
            pipelineId={activePipelineId}
            stages={activeStages}
            search={search}
            filters={filters}
            sort={sort}
            stats={stageColumnStats}
            placed={placed}
            flights={flights}
            canMove={(deal) => canCreate && canEditDeal(deal)}
            renderDeal={renderDealCard}
            onMove={moveOnBoard}
          />
        )
        : view === "chart" ? (
          <CrmChartView
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            query={groupCounts}
            sortBars={grouping.key !== "stage_id"}
            canOpen={() => true}
            onOpen={(group) => {
              const field = CRM_MODULE_REGISTRY.deals.fields.find((item) => item.key === grouping.key);
              if (!field || group.value === null) return;
              setFilters(withGroupFilter(filters, field, group.value));
              setDealPage(1);
              setView("list");
            }}
            empty={empty}
          />
        ) : <Card className="overflow-hidden">
          {dealsQuery.isError && !dealsQuery.data ? <LoadError subject="deals" onRetry={() => void dealsQuery.refetch()} retrying={dealsQuery.isFetching} />
            : totalFilteredDeals === 0 ? empty : <>
              {view === "table" ? (
                <CrmTableView<CrmDealSearchRow> label="Deals table" nameEdit={(deal) => cellEdit("title", deal)} nameLabel="Deal" nameSortField="title" name={(deal) => deal.title} href={(deal) => `/app/crm/deals/${deal.id}`} rows={deals} columns={tableColumns} sort={sort} onSort={onSort} selectedId={previewDeal?.id} onOpen={setPreviewSnapshot} />
              ) : view === "split" ? (
                <CrmSplitView
                  label="Deals"
                  items={deals.map((deal) => ({ id: deal.id, title: deal.title, subtitle: [deal.account_name, money(Number(deal.amount), deal.currency)].filter(Boolean).join(" · "), badge: <Badge variant="secondary">{stageById.get(deal.stage_id)?.name ?? "Unknown"}</Badge> }))}
                  selectedId={previewDeal?.id ?? null}
                  onSelect={(id) => setPreviewSnapshot(deals.find((deal) => deal.id === id) ?? null)}
                >
                  {preview}
                </CrmSplitView>
              ) : <div className="relative overflow-x-auto"><table className="w-full min-w-[850px] text-sm">
                <thead className="border-b bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground"><tr>
                  <th scope="col" className="w-10 px-3 py-2 [&>button]:block"><Checkbox checked={allSelectableDealsSelected} onCheckedChange={(checked) => setSelectedDealIds(checked ? [...selectableDealIds] : [])} aria-label="Select up to 50 editable deals on this page" /></th>
                  <CrmSortHeader field="title" sort={sort} onSort={onSort} className="px-3 py-2">Deal</CrmSortHeader>
                  {visibleColumns.includes("account_id") && <CrmSortHeader field="account_name" sort={sort} onSort={onSort} className="px-3 py-2">Account</CrmSortHeader>}
                  {visibleColumns.includes("stage_id") && <th scope="col" className="px-3 py-2 font-medium">Stage</th>}
                  {visibleColumns.includes("amount") && <CrmSortHeader field="amount" sort={sort} onSort={onSort} className="px-3 py-2 text-right">Amount</CrmSortHeader>}
                  <th scope="col" className="px-3 py-2 whitespace-nowrap font-medium">Next activity</th>
                  {visibleColumns.includes("owner_id") && <th scope="col" className="px-3 py-2 font-medium">Owner</th>}
                  {visibleColumns.includes("expected_close_date") && <CrmSortHeader field="expected_close_date" sort={sort} onSort={onSort} className="px-3 py-2">Closes</CrmSortHeader>}
                  {visibleColumns.includes("created_at") && <CrmSortHeader field="created_at" sort={sort} onSort={onSort} className="px-3 py-2">Created</CrmSortHeader>}
                  {customColumns.visible.map((field) => <CrmSortHeader key={field.id} field={customColumnKey(field.field_key)} sort={sort} onSort={onSort} className="px-3 py-2">{field.label}</CrmSortHeader>)}
                  <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody>{deals.map((deal) => {
                  const stage = stageById.get(deal.stage_id);
                  return <Fragment key={deal.id}>
                    <tr onClick={(event) => { if (isRowClick(event)) setPreviewSnapshot(deal); }} data-state={previewSnapshot?.id === deal.id ? "selected" : undefined} className="cursor-pointer border-b last:border-0 hover:bg-muted/30 data-[state=selected]:bg-primary/5">
                      <td className="w-10 px-3 py-2 [&>button]:block"><Checkbox checked={selectedDealIds.includes(deal.id)} disabled={!canEditDeal(deal) || isClosed(deal) || (selectedDealIds.length >= 50 && !selectedDealIds.includes(deal.id))} onCheckedChange={(checked) => setSelectedDealIds((current) => checked ? [...current, deal.id] : current.filter((id) => id !== deal.id))} aria-label={`Select ${deal.title}`} /></td>
                      <td className="max-w-52 px-3 py-2"><CrmEditableCell edit={cellEdit("title", deal)}><Link className="block truncate font-medium text-primary hover:underline" to={`/app/crm/deals/${deal.id}`}>{deal.title}</Link></CrmEditableCell>{deal.description && <p className="mt-0.5 truncate text-xs text-muted-foreground">{deal.description}</p>}</td>
                      {visibleColumns.includes("account_id") && <td className="max-w-44 truncate px-3 py-2" title={deal.account_name ?? undefined}>{deal.account_name ?? "Account"}</td>}
                      {visibleColumns.includes("stage_id") && <td className="px-3 py-2"><CrmEditableCell edit={cellEdit("stage_id", deal)}><Badge className="whitespace-nowrap" variant={stage?.is_won ? "default" : stage?.is_lost ? "destructive" : "secondary"}>{stage?.name ?? "Unknown"}</Badge></CrmEditableCell></td>}
                      {visibleColumns.includes("amount") && <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums"><CrmEditableCell alignRight edit={cellEdit("amount", deal)}>{money(Number(deal.amount), deal.currency)}</CrmEditableCell></td>}
                      <td className="px-3 py-2">{isClosed(deal) ? "—" : <CrmActivityMarker summary={deal} />}</td>
                      {visibleColumns.includes("owner_id") && <td className="whitespace-nowrap px-3 py-2 text-muted-foreground"><CrmEditableCell edit={cellEdit("owner_id", deal)}>{ownerName(deal.owner_id)}</CrmEditableCell></td>}
                      {visibleColumns.includes("expected_close_date") && <td className="whitespace-nowrap px-3 py-2 text-muted-foreground"><CrmEditableCell edit={cellEdit("expected_close_date", deal)}>{deal.expected_close_date ? dateLabel(deal.expected_close_date) : "—"}</CrmEditableCell></td>}
                      {visibleColumns.includes("created_at") && <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{format(new Date(deal.created_at), "MMM d, yyyy")}</td>}
                      {customColumns.visible.map((field) => <td key={field.id} className="max-w-52 truncate px-3 py-2 text-muted-foreground" title={customColumns.cell(deal.id, field)}><CrmEditableCell edit={customEdit(deal, field)}>{customColumns.cell(deal.id, field)}</CrmEditableCell></td>)}
                      <td className="px-3 py-2"><div className="flex justify-end">{renderDealMenu(deal)}</div></td>
                    </tr>
                    {expandedHistory === deal.id && <tr className="border-b"><td colSpan={10 + customColumns.visible.length} className="px-4 pb-3">{renderHistory()}</td></tr>}
                  </Fragment>;
                })}</tbody>
              </table></div>}
              <CrmPagination page={dealPage} pageSize={dealPageSize} totalCount={totalFilteredDeals} onPageChange={setDealPage} onPageSizeChange={(size) => { setDealPageSize(size); setDealPage(1); }} />
            </>}
        </Card>}
    </CrmListMain>

    {view !== "split" && preview}

    <CrmDeleteRecordsDialog moduleKey="deals" ids={deleting?.ids ?? []} name={deleting?.name ?? ""} onClose={() => setDeleting(null)} onDeleted={() => { setSelectedDealIds([]); setPreviewSnapshot(null); }} />
    <CrmStageTransitionDialog
      pending={pendingTransition}
      isPending={moveDeal.isPending}
      onOpenChange={(open) => { if (!open && !moveDeal.isPending) cancelStageTransition(); }}
      onEditDeal={(deal) => { cancelStageTransition(); openEdit(deal); }}
      onConfirm={(reason, keys) => void confirmStageTransition(reason, keys)}
    />

    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>{editingDeal ? "Edit deal" : "Create deal"}</DialogTitle><DialogDescription>Keep the opportunity connected to its customer account and sales owner.</DialogDescription></DialogHeader>
      <form className="flex flex-col gap-4" onSubmit={(event) => void submitDeal(event)}><div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="crm-deal-title">Deal name *</Label><Input id="crm-deal-title" value={draft.title} onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))} required maxLength={180} placeholder="e.g. Annual safety equipment supply" /></div>
        {!editingDeal && !savedDealId && <><div className="flex flex-col gap-2"><Label>Pipeline *</Label><Select value={draft.pipeline_id} onValueChange={(value) => { const nextStage = stages.filter((stage) => stage.pipeline_id === value).sort((a, b) => a.position - b.position).find((stage) => !stage.is_won && !stage.is_lost); setDraft((current) => ({ ...current, pipeline_id: value, stage_id: nextStage?.id ?? "" })); }}><SelectTrigger><SelectValue placeholder="Choose pipeline" /></SelectTrigger><SelectContent>{pipelines.map((pipeline) => <SelectItem key={pipeline.id} value={pipeline.id}>{pipeline.name}</SelectItem>)}</SelectContent></Select></div><div className="flex flex-col gap-2"><Label>Initial stage *</Label><Select value={draft.stage_id} onValueChange={(value) => setDraft((current) => ({ ...current, stage_id: value }))}><SelectTrigger><SelectValue placeholder="Choose stage" /></SelectTrigger><SelectContent>{stages.filter((stage) => stage.pipeline_id === draft.pipeline_id && !stage.is_won && !stage.is_lost).map((stage) => <SelectItem key={stage.id} value={stage.id}>{stage.name}</SelectItem>)}</SelectContent></Select></div></>}
        <div className="flex flex-col gap-2"><Label>Customer account *</Label><CrmAsyncRecordSelect recordType="customer" value={draft.account_id} onValueChange={(value) => setDraft((current) => ({ ...current, account_id: value, contact_id: "" }))} placeholder="Search customer accounts" /></div>
        <div className="flex flex-col gap-2"><Label>Primary contact</Label><CrmAsyncRecordSelect recordType="contact" value={draft.contact_id} onValueChange={(value) => setDraft((current) => ({ ...current, contact_id: value }))} customerId={draft.account_id} disabled={!draft.account_id} placeholder="Search account contacts" /></div>
        <div className="flex flex-col gap-2"><Label>Deal amount *</Label><Input type="number" min="0" step="0.01" value={draft.amount} onChange={(event) => setDraft((current) => ({ ...current, amount: event.target.value }))} required /></div>
        <div className="flex flex-col gap-2"><Label>Currency *</Label><Input value={draft.currency} onChange={(event) => setDraft((current) => ({ ...current, currency: event.target.value.toUpperCase().slice(0, 3) }))} maxLength={3} minLength={3} required /></div>
        <div className="flex flex-col gap-2"><Label>Expected close date</Label><Input type="date" value={draft.expected_close_date} onChange={(event) => setDraft((current) => ({ ...current, expected_close_date: event.target.value }))} /></div>
        <div className="flex flex-col gap-2"><Label>Deal owner *</Label>{canAssignDeals ? <Select value={draft.owner_id} onValueChange={(value) => setDraft((current) => ({ ...current, owner_id: value }))}><SelectTrigger><SelectValue placeholder="Choose owner" /></SelectTrigger><SelectContent>{(assignmentTargets.data ?? []).map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>)}</SelectContent></Select> : <Input readOnly value={draft.owner_id === user?.id ? "Me" : memberNames.get(draft.owner_id) ?? "Deal owner"} aria-label="Deal owner" />}</div>
        <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="crm-deal-description">Description / next step</Label><Textarea id="crm-deal-description" value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} rows={3} maxLength={5000} placeholder="Add context, requirements or the next action." /></div>
      </div>{customFields.section}{customFieldsError && <p role="alert" className="text-sm text-destructive">{customFieldsError}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={saving || customFields.isBusy}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{editingDeal ? "Save changes" : "Create deal"}</Button></DialogFooter></form>
    </DialogContent></Dialog>
  </div>;
}
