import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { format } from "date-fns";
import { Activity, ArrowDownUp, CalendarDays, CheckCircle2, Clock3, DollarSign, GitBranch, History, LayoutGrid, List, Loader2, Pencil, Plus, Target, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useCustomers, useTeam } from "@/hooks/useCompanyData";
import { useCrmContacts } from "@/hooks/useCrm";
import type { CrmContact, CrmDeal, CrmDealStageHistory, CrmPipeline, CrmPipelineStage } from "@/integrations/supabase/appSchema";
import type { TeamMember } from "@/lib/tenantAdmin";
import { useCreateCrmDeal, useCrmDealStageHistory, useCrmDeals, useCrmPipelines, useCrmPipelineStages, useMoveCrmDealStage, useUpdateCrmDeal } from "@/hooks/useCrmDeals";

const emptyDeals: CrmDeal[] = [];
const emptyHistory: CrmDealStageHistory[] = [];
const emptyPipelines: CrmPipeline[] = [];
const emptyStages: CrmPipelineStage[] = [];
const emptyContacts: CrmContact[] = [];
const emptyMembers: TeamMember[] = [];

type DealDraft = {
  title: string;
  pipeline_id: string;
  stage_id: string;
  account_id: string;
  contact_id: string;
  description: string;
  amount: string;
  currency: string;
  owner_id: string;
  expected_close_date: string;
};

function blankDraft(userId = ""): DealDraft {
  return { title: "", pipeline_id: "", stage_id: "", account_id: "", contact_id: "", description: "", amount: "0", currency: "NGN", owner_id: userId, expected_close_date: "" };
}

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(amount) || 0);
  } catch {
    return `${currency} ${(Number(amount) || 0).toLocaleString()}`;
  }
}

function currencyTotals(items: Array<{ amount: number; currency: string }>) {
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
  const { user, roles } = useAuth();
  const isAdmin = roles.includes("company_admin");
  const isStaff = roles.includes("staff_user");
  const canCreate = isAdmin || isStaff;
  const [view, setView] = useState<"kanban" | "list">("kanban");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.deals.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("deals"));

  const pipelinesQuery = useCrmPipelines();
  const stagesQuery = useCrmPipelineStages();
  const dealsQuery = useCrmDeals(undefined, { search, filters, sort });
  const historyQuery = useCrmDealStageHistory();
  const customersQuery = useCustomers();
  const contactsQuery = useCrmContacts();
  const teamQuery = useTeam();
  const createDeal = useCreateCrmDeal();
  const updateDeal = useUpdateCrmDeal();
  const moveDeal = useMoveCrmDealStage();

  const pipelines = pipelinesQuery.data ?? emptyPipelines;
  const stages = stagesQuery.data ?? emptyStages;
  const deals = dealsQuery.data ?? emptyDeals;
  const history = historyQuery.data ?? emptyHistory;
  const customers = customersQuery.data ?? [];
  const contacts = contactsQuery.data ?? emptyContacts;
  const members = (teamQuery.data?.members ?? emptyMembers).filter((member) => member.status === "Active" && (member.role === "company_admin" || member.role === "staff_user"));

  const defaultPipelineId = pipelines.find((pipeline) => pipeline.is_default)?.id ?? pipelines[0]?.id ?? "";
  const [selectedPipelineId, setSelectedPipelineId] = useState("");
  const activePipelineId = selectedPipelineId || defaultPipelineId;
  const activePipeline = pipelines.find((pipeline) => pipeline.id === activePipelineId);
  const activeStages = stages.filter((stage) => stage.pipeline_id === activePipelineId).sort((a, b) => a.position - b.position);
  const pipelineDeals = deals.filter((deal) => deal.pipeline_id === activePipelineId);
  const stageById = useMemo(() => new Map(stages.map((stage) => [stage.id, stage])), [stages]);
  const accountNames = useMemo(() => new Map(customers.map((account) => [account.id, account.name])), [customers]);
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const historiesByDeal = useMemo(() => {
    const grouped = new Map<string, CrmDealStageHistory[]>();
    for (const row of history) {
      const items = grouped.get(row.deal_id) ?? [];
      items.push(row);
      grouped.set(row.deal_id, items);
    }
    return grouped;
  }, [history]);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<CrmDeal | null>(null);
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null);
  const [pendingLoss, setPendingLoss] = useState<{ dealId: string; stageId: string } | null>(null);
  const [lossReason, setLossReason] = useState("");
  const [draft, setDraft] = useState<DealDraft>(() => blankDraft(user?.id));

  useEffect(() => {
    if (!selectedPipelineId && defaultPipelineId) setSelectedPipelineId(defaultPipelineId);
  }, [defaultPipelineId, selectedPipelineId]);

  const dynamicOptions = useMemo(() => ({
    pipelines: pipelines.map((p) => ({ value: p.id, label: p.name })),
    stages: activeStages.map((s) => ({ value: s.id, label: s.name })),
    customers: customers.map((c) => ({ value: c.id, label: c.name })),
    contacts: contacts.map((c) => ({ value: c.id, label: c.full_name })),
    users: members.map((m) => ({ value: m.user_id, label: m.display_name || m.email || "Team member" })),
  }), [pipelines, activeStages, customers, contacts, members]);

  const filteredDeals = pipelineDeals;

  const openCreate = () => {
    const pipelineId = activePipelineId;
    const initialStage = activeStages.find((stage) => !stage.is_won && !stage.is_lost) ?? activeStages[0];
    setEditingDeal(null);
    setDraft({ ...blankDraft(user?.id), pipeline_id: pipelineId, stage_id: initialStage?.id ?? "" });
    setDialogOpen(true);
  };

  const openEdit = (deal: CrmDeal) => {
    setEditingDeal(deal);
    setDraft({
      title: deal.title,
      pipeline_id: deal.pipeline_id,
      stage_id: deal.stage_id,
      account_id: deal.account_id,
      contact_id: deal.contact_id ?? "",
      description: deal.description ?? "",
      amount: String(deal.amount),
      currency: deal.currency,
      owner_id: deal.owner_id,
      expected_close_date: deal.expected_close_date ?? "",
    });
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
      account_id: draft.account_id,
      contact_id: draft.contact_id || null,
      title: draft.title.trim(),
      description: draft.description.trim() || null,
      amount,
      currency: draft.currency.trim().toUpperCase(),
      owner_id: isAdmin ? draft.owner_id : user?.id ?? draft.owner_id,
      expected_close_date: draft.expected_close_date || null,
    };
    try {
      if (editingDeal) {
        await updateDeal.mutateAsync({ id: editingDeal.id, ...payload });
        toast.success("Deal updated");
      } else {
        await createDeal.mutateAsync({ ...payload, pipeline_id: draft.pipeline_id, stage_id: draft.stage_id });
        toast.success("Deal created");
      }
      setDialogOpen(false);
    } catch (error) {
      toast.error(editingDeal ? "Deal could not be updated" : "Deal could not be created", {
        description: error instanceof Error ? error.message : "Check your access and try again.",
      });
    }
  };

  const moveToStage = async (dealId: string, stageId: string) => {
    if (stageById.get(stageId)?.is_lost) {
      setLossReason("");
      setPendingLoss({ dealId, stageId });
      return;
    }
    try {
      await moveDeal.mutateAsync({ dealId, stageId });
      toast.success("Deal stage updated");
    } catch (error) {
      toast.error("Deal stage could not be updated", { description: error instanceof Error ? error.message : "Check your permissions." });
    }
  };

  const confirmLostDeal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pendingLoss || lossReason.trim().length < 3) {
      toast.error("Please provide a brief reason for losing this deal.");
      return;
    }
    try {
      await moveDeal.mutateAsync({ dealId: pendingLoss.dealId, stageId: pendingLoss.stageId, reason: lossReason.trim() });
      setPendingLoss(null);
      setLossReason("");
      toast.success("Deal marked as lost");
    } catch (error) {
      toast.error("Deal stage could not be updated", { description: error instanceof Error ? error.message : "Check your permissions." });
    }
  };

  const openDeals = pipelineDeals.filter((deal) => {
    const stage = stageById.get(deal.stage_id);
    return stage && !stage.is_won && !stage.is_lost;
  });
  const wonDeals = pipelineDeals.filter((deal) => stageById.get(deal.stage_id)?.is_won);
  const lostDeals = pipelineDeals.filter((deal) => stageById.get(deal.stage_id)?.is_lost);
  const closedDeals = wonDeals.length + lostDeals.length;
  const winRateLabel = closedDeals ? `${Math.round((wonDeals.length / closedDeals) * 100)}%` : "—";
  const pipelineValueLabel = currencyTotals(openDeals.map((deal) => ({ amount: Number(deal.amount), currency: deal.currency })));
  const weightedForecastLabel = currencyTotals(openDeals.map((deal) => ({ amount: Number(deal.amount) * (Number(stageById.get(deal.stage_id)?.probability ?? 0) / 100), currency: deal.currency })));
  const wonValueLabel = currencyTotals(wonDeals.map((deal) => ({ amount: Number(deal.amount), currency: deal.currency })));
  const lostValueLabel = currencyTotals(lostDeals.map((deal) => ({ amount: Number(deal.amount), currency: deal.currency })));
  const closeSoon = openDeals.filter((deal) => {
    if (!deal.expected_close_date) return false;
    const closeDate = new Date(`${deal.expected_close_date}T00:00:00`).getTime();
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    return closeDate >= todayStart.getTime() && closeDate <= todayStart.getTime() + 30 * 86400000;
  }).length;
  const overdueCloseCount = openDeals.filter((deal) => deal.expected_close_date
    && new Date(`${deal.expected_close_date}T00:00:00`).getTime() < new Date().setHours(0, 0, 0, 0)).length;
  const ownerPerformance = useMemo(() => {
    const grouped = new Map<string, { count: number; open: Array<{ amount: number; currency: string }>; won: Array<{ amount: number; currency: string }>; lost: Array<{ amount: number; currency: string }> }>();
    for (const deal of pipelineDeals) {
      const current = grouped.get(deal.owner_id) ?? { count: 0, open: [], won: [], lost: [] };
      current.count += 1;
      const stage = stageById.get(deal.stage_id);
      const item = { amount: Number(deal.amount), currency: deal.currency };
      if (stage?.is_won) current.won.push(item);
      else if (stage?.is_lost) current.lost.push(item);
      else current.open.push(item);
      grouped.set(deal.owner_id, current);
    }
    return [...grouped.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [pipelineDeals, stageById]);
  const loading = pipelinesQuery.isLoading || stagesQuery.isLoading || dealsQuery.isLoading;
  const failed = pipelinesQuery.isError || stagesQuery.isError || dealsQuery.isError;
  const saving = createDeal.isPending || updateDeal.isPending;
  const availableContacts = contacts.filter((contact) => contact.customer_id === draft.account_id && contact.is_active);

  const renderHistory = (deal: CrmDeal) => {
    const rows = historiesByDeal.get(deal.id) ?? [];
    return (
      <div className="mt-3 border-t border-border pt-3">
        {rows.length === 0 ? <p className="text-xs text-muted-foreground">No stage history recorded.</p> : (
          <ol className="flex flex-col gap-2">
            {rows.slice(0, 8).map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-3 text-xs">
                <span className="min-w-0 text-muted-foreground">{item.from_stage_id ? stageById.get(item.from_stage_id)?.name ?? "Previous stage" : "Deal created"} <ArrowDownUp className="mx-1 inline h-3 w-3" /> {stageById.get(item.to_stage_id)?.name ?? "Stage"}{item.change_reason ? ` · ${item.change_reason}` : ""}</span>
                <span className="shrink-0 text-muted-foreground">{format(new Date(item.changed_at), "MMM d, yyyy")}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  };

  const renderDealCard = (deal: CrmDeal) => {
    const stage = stageById.get(deal.stage_id);
    const canEdit = isAdmin || (isStaff && deal.owner_id === user?.id);
    return (
      <Card key={deal.id} draggable={canEdit} onDragStart={(event) => event.dataTransfer.setData("text/plain", deal.id)} className="min-w-0 cursor-default">
        <CardContent className="flex flex-col gap-3 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="break-words text-sm font-semibold">{deal.title}</p><p className="mt-1 truncate text-xs text-muted-foreground">{accountNames.get(deal.account_id) ?? "Customer account"}</p></div>
            <p className="shrink-0 text-sm font-semibold tabular-nums">{money(Number(deal.amount), deal.currency)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={stage?.is_won ? "default" : stage?.is_lost ? "destructive" : "secondary"}>{stage?.name ?? "Unassigned stage"}</Badge>
            <Badge variant="outline">{Number(stage?.probability ?? 0)}%</Badge>
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>{memberNames.get(deal.owner_id) ?? (deal.owner_id === user?.id ? "Me" : "Owner")}</span>
            <span>{dateLabel(deal.expected_close_date)}</span>
          </div>
          {canEdit && <div className="flex items-center gap-2 border-t border-border pt-2">
            <Button size="sm" variant="outline" className="h-8" onClick={() => openEdit(deal)}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
            <Select value={deal.stage_id} onValueChange={(value) => void moveToStage(deal.id, value)}>
              <SelectTrigger aria-label={`Move ${deal.title} to stage`} className="h-8 flex-1 text-xs"><SelectValue placeholder="Move stage" /></SelectTrigger>
              <SelectContent>{stages.filter((item) => item.pipeline_id === deal.pipeline_id).map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>}
          <Button size="sm" variant="ghost" className="h-7 justify-start px-1 text-xs text-muted-foreground" onClick={() => setExpandedHistory((value) => value === deal.id ? null : deal.id)}>
            <History className="mr-1 h-3.5 w-3.5" />{expandedHistory === deal.id ? "Hide stage history" : "View stage history"}
          </Button>
          {expandedHistory === deal.id && renderHistory(deal)}
        </CardContent>
      </Card>
    );
  };

  return (
    <div>
      <PageHeader title="Deals & sales pipeline" description="Track opportunities from qualification through negotiation, and forecast the value of your sales pipeline." actions={canCreate ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Create deal</Button> : undefined} />
      <CrmNavigation />
      <main className="flex flex-col gap-5 p-6">
        {failed && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Deals and pipelines could not be loaded. Confirm the CRM Phase 2 database migration is installed and your company access is active.</p>}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2"><GitBranch className="h-4 w-4 text-muted-foreground" /><span className="text-sm font-medium">Pipeline</span><Select value={activePipelineId} onValueChange={setSelectedPipelineId}><SelectTrigger className="w-[220px]"><SelectValue placeholder="Choose pipeline" /></SelectTrigger><SelectContent>{pipelines.map((pipeline) => <SelectItem key={pipeline.id} value={pipeline.id}>{pipeline.name}{pipeline.is_default ? " · Default" : ""}</SelectItem>)}</SelectContent></Select></div>
          <div className="flex rounded-md border p-1 self-start sm:self-auto"><Button aria-label="Kanban view" variant={view === "kanban" ? "secondary" : "ghost"} size="sm" className="h-8 px-2" onClick={() => setView("kanban")}><LayoutGrid className="h-4 w-4" /></Button><Button aria-label="List view" variant={view === "list" ? "secondary" : "ghost"} size="sm" className="h-8 px-2" onClick={() => setView("list")}><List className="h-4 w-4" /></Button></div>
        </div>
        <Card className="p-3">
          <CrmSavedViewsToolbar
            moduleKey="deals"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search deal title, description or currency"
            filters={filters}
            onFiltersChange={setFilters}
            sort={sort}
            onSortChange={setSort}
            visibleColumns={visibleColumns}
            onVisibleColumnsChange={setVisibleColumns}
            showColumnSelector={view === "list"}
            dynamicOptions={dynamicOptions}
          />
        </Card>

        <section aria-label="Sales forecast summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Open pipeline value</CardTitle><DollarSign className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : pipelineValueLabel}</p><p className="mt-1 text-xs text-muted-foreground">{openDeals.length} active opportunities</p></CardContent></Card>
          <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Weighted forecast</CardTitle><TrendingUp className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : weightedForecastLabel}</p><p className="mt-1 text-xs text-muted-foreground">Amount multiplied by stage probability</p></CardContent></Card>
          <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Won value</CardTitle><CheckCircle2 className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : wonValueLabel}</p><p className="mt-1 text-xs text-muted-foreground">{wonDeals.length} won deals in this pipeline</p></CardContent></Card>
          <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Lost value</CardTitle><Target className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : lostValueLabel}</p><p className="mt-1 text-xs text-muted-foreground">{lostDeals.length} lost deals in this pipeline</p></CardContent></Card>
          <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Win rate</CardTitle><CheckCircle2 className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : winRateLabel}</p><p className="mt-1 text-xs text-muted-foreground">Won deals as a share of closed deals{closedDeals ? ` (${closedDeals} closed)` : " · No closed deals yet"}</p></CardContent></Card>
          <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Closing in 30 days</CardTitle><CalendarDays className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : closeSoon}</p><p className="mt-1 text-xs text-muted-foreground">Open deals with near-term close dates</p></CardContent></Card>
          <Card><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">Overdue close dates</CardTitle><Clock3 className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{loading ? "—" : overdueCloseCount}</p><p className="mt-1 text-xs text-muted-foreground">Open deals past their expected close date</p></CardContent></Card>
        </section>

        <Card>
          <CardHeader><CardTitle>Stage distribution</CardTitle><CardDescription>Deal count across the active sales pipeline stages.</CardDescription></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {activeStages.map((stage) => {
              const count = pipelineDeals.filter((deal) => deal.stage_id === stage.id).length;
              const share = pipelineDeals.length ? Math.round((count / pipelineDeals.length) * 100) : 0;
              return <div key={stage.id} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 text-sm"><span className="font-medium">{stage.name}</span><span className="text-muted-foreground tabular-nums">{count} · {share}%</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${stage.name} deal distribution`} aria-valuenow={count} aria-valuemin={0} aria-valuemax={Math.max(pipelineDeals.length, 1)}><div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} /></div>
              </div>;
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3"><div><CardTitle>{activePipeline?.name ?? "Sales pipeline"}</CardTitle><CardDescription>Move deals between stages. Every stage change is recorded in the deal history.</CardDescription></div><Badge variant="outline">{filteredDeals.length} deals</Badge></CardHeader>
          <CardContent>
            {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading sales pipeline</div> : !activePipeline ? <div className="py-12 text-center"><Target className="mx-auto h-8 w-8 text-muted-foreground" /><h2 className="mt-3 font-medium">No sales pipeline yet</h2><p className="mt-1 text-sm text-muted-foreground">The Phase 2 migration creates a default pipeline for each company.</p></div> : filteredDeals.length === 0 ? <div className="py-12 text-center"><Activity className="mx-auto h-8 w-8 text-muted-foreground" /><h2 className="mt-3 font-medium">{pipelineDeals.length ? "No deals match this search" : "No deals in this pipeline yet"}</h2><p className="mt-1 text-sm text-muted-foreground">Create a deal to start tracking sales opportunities.</p>{canCreate && !pipelineDeals.length && <Button className="mt-4" size="sm" onClick={openCreate}><Plus className="mr-1 h-4 w-4" />Create first deal</Button>}</div> : view === "kanban" ? (
              <div className="flex gap-4 overflow-x-auto pb-3">
                {activeStages.map((stage) => {
                  const stageDeals = filteredDeals.filter((deal) => deal.stage_id === stage.id);
                  const stageTotal = currencyTotals(stageDeals.map((deal) => ({ amount: Number(deal.amount), currency: deal.currency })));
                  return <section key={stage.id} aria-label={`${stage.name} stage`} className="w-[290px] shrink-0 rounded-lg border bg-muted/20 p-3" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const dealId = event.dataTransfer.getData("text/plain"); if (dealId && canCreate) void moveToStage(dealId, stage.id); }}>
                    <div className="mb-3 flex items-start justify-between gap-2"><div><h3 className="text-sm font-semibold">{stage.name}</h3><p className="mt-1 text-xs text-muted-foreground">{stageDeals.length} deals · {stageTotal}</p></div><Badge variant="outline">{Number(stage.probability)}%</Badge></div>
                    <div className="flex min-h-24 flex-col gap-2">{stageDeals.map(renderDealCard)}{stageDeals.length === 0 && <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">Drop a deal here</p>}</div>
                  </section>;
                })}
              </div>
            ) : (
              <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-sm"><thead className="border-b bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-3 py-3">Deal</th>{visibleColumns.includes("account_id") && <th className="px-3 py-3">Account</th>}{visibleColumns.includes("stage_id") && <th className="px-3 py-3">Stage</th>}{visibleColumns.includes("amount") && <th className="px-3 py-3">Amount</th>}{visibleColumns.includes("owner_id") && <th className="px-3 py-3">Owner</th>}{visibleColumns.includes("expected_close_date") && <th className="px-3 py-3">Expected close</th>}{visibleColumns.includes("created_at") && <th className="px-3 py-3">Created</th>}<th className="px-3 py-3 text-right">Actions</th></tr></thead><tbody>{filteredDeals.map((deal) => { const stage = stageById.get(deal.stage_id); const canEdit = isAdmin || (isStaff && deal.owner_id === user?.id); return <tr key={deal.id} className="border-b last:border-0"><td className="px-3 py-3"><p className="font-medium">{deal.title}</p><p className="mt-1 text-xs text-muted-foreground">{deal.description || "—"}</p></td>{visibleColumns.includes("account_id") && <td className="px-3 py-3">{accountNames.get(deal.account_id) ?? "Account"}</td>}{visibleColumns.includes("stage_id") && <td className="px-3 py-3"><Badge variant={stage?.is_won ? "default" : stage?.is_lost ? "destructive" : "secondary"}>{stage?.name ?? "Unknown"}</Badge></td>}{visibleColumns.includes("amount") && <td className="px-3 py-3 font-medium tabular-nums">{money(Number(deal.amount), deal.currency)}</td>}{visibleColumns.includes("owner_id") && <td className="px-3 py-3">{memberNames.get(deal.owner_id) ?? "Owner"}</td>}{visibleColumns.includes("expected_close_date") && <td className="px-3 py-3">{dateLabel(deal.expected_close_date)}</td>}{visibleColumns.includes("created_at") && <td className="px-3 py-3">{dateLabel(deal.created_at)}</td>}<td className="px-3 py-3"><div className="flex justify-end gap-1">{canEdit && <Button size="sm" variant="outline" onClick={() => openEdit(deal)}>Edit</Button>}<Button size="sm" variant="ghost" onClick={() => setExpandedHistory((value) => value === deal.id ? null : deal.id)}><History className="h-4 w-4" /></Button></div>{expandedHistory === deal.id && renderHistory(deal)}</td></tr>; })}</tbody></table></div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Salesperson performance</CardTitle><CardDescription>Deal ownership and value by team member for the selected pipeline.</CardDescription></CardHeader>
          <CardContent>
            {ownerPerformance.length === 0 ? <p className="py-5 text-sm text-muted-foreground">Sales performance will appear when deals are assigned to team members.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-3 py-3">Owner</th><th className="px-3 py-3">Deals</th><th className="px-3 py-3">Open value</th><th className="px-3 py-3">Won value</th><th className="px-3 py-3">Lost value</th><th className="px-3 py-3">Win rate</th></tr></thead><tbody>{ownerPerformance.map(([ownerId, stats]) => <tr key={ownerId} className="border-b last:border-0"><td className="px-3 py-3 font-medium">{memberNames.get(ownerId) ?? (ownerId === user?.id ? "Me" : "Team member")}</td><td className="px-3 py-3 tabular-nums">{stats.count}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.open)}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.won)}</td><td className="px-3 py-3 tabular-nums">{currencyTotals(stats.lost)}</td><td className="px-3 py-3 tabular-nums">{stats.won.length + stats.lost.length ? `${Math.round((stats.won.length / (stats.won.length + stats.lost.length)) * 100)}%` : "—"}</td></tr>)}</tbody></table></div>}
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground"><Clock3 className="mr-1 inline h-3.5 w-3.5" />Forecast values are calculated from deal amount and stage probability. Amounts are grouped by currency; no foreign-exchange conversion is applied.</p>
      </main>

      <Dialog open={Boolean(pendingLoss)} onOpenChange={(open) => { if (!open) setPendingLoss(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Why was this deal lost?</DialogTitle><DialogDescription>Record the reason so your team can review lost opportunities and improve future sales outcomes.</DialogDescription></DialogHeader>
          <form onSubmit={(event) => void confirmLostDeal(event)} className="flex flex-col gap-3">
            <Label htmlFor="crm-deal-loss-reason">Reason for loss *</Label>
            <Textarea id="crm-deal-loss-reason" value={lossReason} onChange={(event) => setLossReason(event.target.value)} minLength={3} maxLength={2000} rows={4} placeholder="e.g. Budget not approved, competitor selected, or project deferred." required />
            <DialogFooter><Button type="button" variant="outline" onClick={() => setPendingLoss(null)}>Cancel</Button><Button type="submit" disabled={moveDeal.isPending || lossReason.trim().length < 3}>{moveDeal.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirm lost</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{editingDeal ? "Edit deal" : "Create deal"}</DialogTitle><DialogDescription>Keep the opportunity connected to its customer account and sales owner.</DialogDescription></DialogHeader>
          <form className="flex flex-col gap-4" onSubmit={(event) => void submitDeal(event)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="crm-deal-title">Deal name *</Label><Input id="crm-deal-title" value={draft.title} onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))} required maxLength={180} placeholder="e.g. Annual safety equipment supply" /></div>
              {!editingDeal && <><div className="flex flex-col gap-2"><Label>Pipeline *</Label><Select value={draft.pipeline_id} onValueChange={(value) => { const nextStage = stages.filter((item) => item.pipeline_id === value).sort((a, b) => a.position - b.position).find((item) => !item.is_won && !item.is_lost); setDraft((current) => ({ ...current, pipeline_id: value, stage_id: nextStage?.id ?? "" })); }}><SelectTrigger><SelectValue placeholder="Choose pipeline" /></SelectTrigger><SelectContent>{pipelines.map((pipeline) => <SelectItem key={pipeline.id} value={pipeline.id}>{pipeline.name}</SelectItem>)}</SelectContent></Select></div><div className="flex flex-col gap-2"><Label>Initial stage *</Label><Select value={draft.stage_id} onValueChange={(value) => setDraft((current) => ({ ...current, stage_id: value }))}><SelectTrigger><SelectValue placeholder="Choose stage" /></SelectTrigger><SelectContent>{stages.filter((stage) => stage.pipeline_id === draft.pipeline_id && !stage.is_won && !stage.is_lost).map((stage) => <SelectItem key={stage.id} value={stage.id}>{stage.name}</SelectItem>)}</SelectContent></Select></div></>}
              <div className="flex flex-col gap-2"><Label>Customer account *</Label><Select value={draft.account_id} onValueChange={(value) => setDraft((current) => ({ ...current, account_id: value, contact_id: "" }))}><SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger><SelectContent>{customers.map((account) => <SelectItem key={account.id} value={account.id}>{account.name}</SelectItem>)}</SelectContent></Select></div>
              <div className="flex flex-col gap-2"><Label>Primary contact</Label><Select value={draft.contact_id} onValueChange={(value) => setDraft((current) => ({ ...current, contact_id: value }))} disabled={!draft.account_id}><SelectTrigger><SelectValue placeholder="Optional contact" /></SelectTrigger><SelectContent>{availableContacts.map((contact) => <SelectItem key={contact.id} value={contact.id}>{contact.full_name}</SelectItem>)}</SelectContent></Select></div>
              <div className="flex flex-col gap-2"><Label>Deal amount *</Label><Input type="number" min="0" step="0.01" value={draft.amount} onChange={(event) => setDraft((current) => ({ ...current, amount: event.target.value }))} required /></div>
              <div className="flex flex-col gap-2"><Label>Currency *</Label><Input value={draft.currency} onChange={(event) => setDraft((current) => ({ ...current, currency: event.target.value.toUpperCase().slice(0, 3) }))} maxLength={3} minLength={3} required /></div>
              <div className="flex flex-col gap-2"><Label>Expected close date</Label><Input type="date" value={draft.expected_close_date} onChange={(event) => setDraft((current) => ({ ...current, expected_close_date: event.target.value }))} /></div>
              <div className="flex flex-col gap-2"><Label>Deal owner *</Label><Select value={draft.owner_id} onValueChange={(value) => setDraft((current) => ({ ...current, owner_id: value }))} disabled={!isAdmin}><SelectTrigger><SelectValue placeholder="Choose owner" /></SelectTrigger><SelectContent>{members.length ? members.map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || member.email || "Team member"}</SelectItem>) : user ? <SelectItem key={user.id} value={user.id}>Me</SelectItem> : null}</SelectContent></Select></div>
              <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="crm-deal-description">Description / next step</Label><Textarea id="crm-deal-description" value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} rows={3} maxLength={5000} placeholder="Add context, requirements or the next action." /></div>
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{editingDeal ? "Save changes" : "Create deal"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
