import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ArrowDown, ArrowUp, Check, GitBranch, Loader2, Plus, Save, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useCreateCrmPipeline, useCreateCrmPipelineStage, useCrmPipelines, useCrmPipelineStages, useReorderCrmPipelineStages, useSetDefaultCrmPipeline, useUpdateCrmPipelineStage } from "@/hooks/useCrmDeals";
import { useCrmDealPipelineMetrics } from "@/hooks/useCrmMetrics";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import type { CrmPipeline, CrmPipelineStage } from "@/integrations/supabase/appSchema";

const emptyPipelines: CrmPipeline[] = [];
const emptyStages: CrmPipelineStage[] = [];
type StageDraft = { name: string; probability: string };

export default function CrmPipelines() {
  const { companyId, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const canManage = roles.includes("company_admin") || Boolean(crmAccess.data?.canManagePipelines);
  const pipelinesQuery = useCrmPipelines();
  const stagesQuery = useCrmPipelineStages();
  const metricsQuery = useCrmDealPipelineMetrics();
  const createPipeline = useCreateCrmPipeline();
  const setDefault = useSetDefaultCrmPipeline();
  const createStage = useCreateCrmPipelineStage();
  const updateStage = useUpdateCrmPipelineStage();
  const reorderStages = useReorderCrmPipelineStages();
  const pipelines = pipelinesQuery.data ?? emptyPipelines;
  const stages = stagesQuery.data ?? emptyStages;
  const metrics = metricsQuery.data ?? [];
  const [pipelineName, setPipelineName] = useState("");
  const [newStageNames, setNewStageNames] = useState<Record<string, string>>({});
  const [newStageProbabilities, setNewStageProbabilities] = useState<Record<string, string>>({});
  const [stageDrafts, setStageDrafts] = useState<Record<string, StageDraft>>({});
  const [savingStageId, setSavingStageId] = useState<string | null>(null);

  const { dealsByStage, dealsByPipeline } = useMemo(() => {
    const byStage = new Map<string, number>();
    const byPipeline = new Map<string, number>();
    for (const row of metrics) {
      const count = Number(row.deal_count) || 0;
      byStage.set(row.stage_id, (byStage.get(row.stage_id) ?? 0) + count);
      byPipeline.set(row.pipeline_id, (byPipeline.get(row.pipeline_id) ?? 0) + count);
    }
    return { dealsByStage: byStage, dealsByPipeline: byPipeline };
  }, [metrics]);

  const submitPipeline = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = pipelineName.trim();
    if (name.length < 2) return;
    try {
      await createPipeline.mutateAsync(name);
      setPipelineName("");
      toast.success("Sales pipeline created", { description: "The new pipeline includes the standard sales stages." });
    } catch (error) {
      toast.error("Pipeline could not be created", { description: error instanceof Error ? error.message : "Check your permissions and try again." });
    }
  };

  const makeDefault = async (pipelineId: string) => {
    try {
      await setDefault.mutateAsync(pipelineId);
      toast.success("Default pipeline updated");
    } catch (error) {
      toast.error("Default pipeline could not be changed", { description: error instanceof Error ? error.message : "Try again." });
    }
  };

  const addStage = async (pipeline: CrmPipeline) => {
    const name = (newStageNames[pipeline.id] ?? "").trim();
    const probability = Number(newStageProbabilities[pipeline.id] ?? 50);
    if (!name || !Number.isFinite(probability) || probability < 0 || probability > 100) {
      toast.error("Enter a stage name and a probability from 0 to 100.");
      return;
    }
    const pipelineStages = stages.filter((stage) => stage.pipeline_id === pipeline.id);
    const position = Math.max(0, ...pipelineStages.map((stage) => stage.position)) + 1;
    try {
      await createStage.mutateAsync({ company_id: companyId!, pipeline_id: pipeline.id, name, position, probability, is_won: false, is_lost: false, is_active: true });
      setNewStageNames((current) => ({ ...current, [pipeline.id]: "" }));
      setNewStageProbabilities((current) => ({ ...current, [pipeline.id]: "50" }));
      toast.success("Pipeline stage added");
    } catch (error) {
      toast.error("Stage could not be added", { description: error instanceof Error ? error.message : "Try again." });
    }
  };

  const moveStageOrder = async (pipeline: CrmPipeline, index: number, direction: -1 | 1) => {
    const ordered = stages.filter((stage) => stage.pipeline_id === pipeline.id).sort((a, b) => a.position - b.position);
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= ordered.length) return;
    const ids = ordered.map((stage) => stage.id);
    [ids[index], ids[nextIndex]] = [ids[nextIndex], ids[index]];
    try {
      await reorderStages.mutateAsync({ pipelineId: pipeline.id, stageIds: ids });
      toast.success("Pipeline stage order updated");
    } catch (error) {
      toast.error("Stage order could not be updated", { description: error instanceof Error ? error.message : "Try again." });
    }
  };

  const saveStage = async (stage: CrmPipelineStage) => {
    const draft = stageDrafts[stage.id] ?? { name: stage.name, probability: String(stage.probability) };
    const probability = Number(draft.probability);
    if (!draft.name.trim() || draft.name.trim().length > 80 || !Number.isFinite(probability) || probability < 0 || probability > 100) {
      toast.error("Stage name and probability are invalid.");
      return;
    }
    setSavingStageId(stage.id);
    try {
      await updateStage.mutateAsync({ id: stage.id, name: draft.name.trim(), probability });
      toast.success("Stage updated");
    } catch (error) {
      toast.error("Stage could not be updated", { description: error instanceof Error ? error.message : "Try again." });
    } finally {
      setSavingStageId(null);
    }
  };

  const loading = pipelinesQuery.isLoading || stagesQuery.isLoading || metricsQuery.isLoading;
  const failed = pipelinesQuery.isError || stagesQuery.isError || metricsQuery.isError;

  return (
    <div>
      <PageHeader title="Sales pipelines" description="Configure company sales pipelines and the stages used to track opportunities." />
      <CrmNavigation />
      <main className="flex flex-col gap-5 p-6">
        {failed && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Pipeline settings couldn’t be loaded. Refresh the page, or ask your administrator to check your access.</p>}
        {!canManage && <p className="rounded-md border p-3 text-sm text-muted-foreground">You can view your company pipelines. Pipeline configuration requires CRM pipeline-management access.</p>}
        {canManage && <Card><CardHeader><CardTitle className="text-base">Create a pipeline</CardTitle><CardDescription>A new pipeline starts with Qualification, Needs Analysis, Proposal, Negotiation, Closed Won and Closed Lost stages.</CardDescription></CardHeader><CardContent><form onSubmit={(event) => void submitPipeline(event)} className="flex flex-col gap-3 sm:flex-row"><div className="flex-1"><Label htmlFor="crm-new-pipeline" className="sr-only">Pipeline name</Label><Input id="crm-new-pipeline" value={pipelineName} onChange={(event) => setPipelineName(event.target.value)} minLength={2} maxLength={100} placeholder="e.g. Enterprise Sales" required /></div><Button type="submit" disabled={createPipeline.isPending || pipelineName.trim().length < 2}>{createPipeline.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}Create pipeline</Button></form></CardContent></Card>}
        {loading ? <Card><CardContent className="flex items-center justify-center gap-2 p-14 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading pipeline settings</CardContent></Card> : pipelines.length === 0 ? <Card><CardContent className="flex flex-col items-center gap-3 p-12 text-center"><GitBranch className="h-8 w-8 text-muted-foreground" /><h2 className="font-medium">No pipelines configured</h2><p className="text-sm text-muted-foreground">The CRM pipeline migration seeds a default pipeline for your company.</p></CardContent></Card> : pipelines.map((pipeline) => {
          const pipelineStages = stages.filter((stage) => stage.pipeline_id === pipeline.id).sort((a, b) => a.position - b.position);
          return <Card key={pipeline.id}>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><div className="flex flex-wrap items-center gap-2"><CardTitle>{pipeline.name}</CardTitle>{pipeline.is_default && <Badge>Default pipeline</Badge>}</div><CardDescription className="mt-1">{pipelineStages.length} active stages · {dealsByPipeline.get(pipeline.id) ?? 0} deals</CardDescription></div>{canManage && !pipeline.is_default && <Button size="sm" variant="outline" onClick={() => void makeDefault(pipeline.id)} disabled={setDefault.isPending}><Check className="mr-2 h-4 w-4" />Make default</Button>}</CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">{pipelineStages.map((stage, index) => {
                const draft = stageDrafts[stage.id] ?? { name: stage.name, probability: String(stage.probability) };
                const stageCount = dealsByStage.get(stage.id) ?? 0;
                return <div key={stage.id} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_130px_auto] sm:items-end">
                  <div className="flex min-w-0 items-end gap-2"><div className="flex shrink-0 flex-col gap-1"><Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Move ${stage.name} up`} disabled={!canManage || index === 0 || reorderStages.isPending} onClick={() => void moveStageOrder(pipeline, index, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button><Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Move ${stage.name} down`} disabled={!canManage || index === pipelineStages.length - 1 || reorderStages.isPending} onClick={() => void moveStageOrder(pipeline, index, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button></div><div className="flex min-w-0 flex-1 flex-col gap-1"><Label htmlFor={`stage-name-${stage.id}`}>Stage name</Label><Input id={`stage-name-${stage.id}`} value={draft.name} disabled={!canManage} onChange={(event) => setStageDrafts((current) => ({ ...current, [stage.id]: { ...draft, name: event.target.value } }))} maxLength={80} /></div></div>
                  <div className="flex flex-col gap-1"><Label htmlFor={`stage-probability-${stage.id}`}>Probability (%)</Label><Input id={`stage-probability-${stage.id}`} type="number" min="0" max="100" step="1" value={draft.probability} disabled={!canManage || stage.is_won || stage.is_lost} onChange={(event) => setStageDrafts((current) => ({ ...current, [stage.id]: { ...draft, probability: event.target.value } }))} /></div>
                  <div className="flex items-center justify-between gap-2 sm:justify-end"><div className="flex flex-wrap gap-1">{stage.is_won && <Badge variant="default">Won</Badge>}{stage.is_lost && <Badge variant="destructive">Lost</Badge>}{!stage.is_won && !stage.is_lost && <Badge variant="outline">Open</Badge>}<Badge variant="secondary">{stageCount} deals</Badge></div>{canManage && <Button size="sm" variant="outline" onClick={() => void saveStage(stage)} disabled={savingStageId === stage.id}><Save className="mr-1 h-3.5 w-3.5" />Save</Button>}</div>
                </div>;
              })}</div>
              {canManage && <form className="grid gap-2 rounded-md border border-dashed p-3 sm:grid-cols-[minmax(0,1fr)_130px_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); void addStage(pipeline); }}><div className="flex flex-col gap-1"><Label htmlFor={`new-stage-${pipeline.id}`}>Add stage</Label><Input id={`new-stage-${pipeline.id}`} value={newStageNames[pipeline.id] ?? ""} onChange={(event) => setNewStageNames((current) => ({ ...current, [pipeline.id]: event.target.value }))} placeholder="e.g. Contract review" maxLength={80} required /></div><div className="flex flex-col gap-1"><Label htmlFor={`new-stage-prob-${pipeline.id}`}>Probability (%)</Label><Input id={`new-stage-prob-${pipeline.id}`} type="number" min="0" max="100" value={newStageProbabilities[pipeline.id] ?? "50"} onChange={(event) => setNewStageProbabilities((current) => ({ ...current, [pipeline.id]: event.target.value }))} /></div><Button type="submit" variant="outline" disabled={createStage.isPending}><Plus className="mr-1 h-4 w-4" />Add stage</Button></form>}
              <p className="text-xs text-muted-foreground"><Settings2 className="mr-1 inline h-3.5 w-3.5" />Won and Lost terminal stages are managed separately from open sales stages. Existing deals remain attached to their stage when its display name or probability changes.</p>
            </CardContent>
          </Card>;
        })}
      </main>
    </div>
  );
}
