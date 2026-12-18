import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmDeal, CrmDealStageHistory, CrmPipeline, CrmPipelineStage, CrmPipelineBoardPreference, CrmPipelineStageRequirement, CrmDealStageAgeingMetric, CrmPipelineStageChecklistItem, CrmStageRequiredField } from "@/integrations/supabase/appSchema";
import { applyCrmFilterQuery, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import type { CrmListQueryOptions } from "./useCrm";

export type CrmDealCreateInput = Pick<CrmDeal,
  "pipeline_id" | "stage_id" | "account_id" | "contact_id" | "title" | "description" | "amount" | "currency" | "owner_id" | "expected_close_date"
>;
export type CrmDealUpdateInput = Partial<Pick<CrmDeal,
  "account_id" | "contact_id" | "title" | "description" | "amount" | "currency" | "owner_id" | "expected_close_date"
>> & { id: string };
export type CrmPipelineStageCreateInput = Pick<CrmPipelineStage,
  "company_id" | "pipeline_id" | "name" | "position" | "probability" | "is_won" | "is_lost" | "is_active"
>;

export function useCrmDeals(pipelineId?: string, options?: CrmListQueryOptions) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-deals", companyId, user?.id, pipelineId ?? "all", options?.search ?? "", options?.filters ?? null, options?.sort ?? null],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      let base = supabase.from("crm_deals").select("*").eq("company_id", companyId);
      if (pipelineId) base = base.eq("pipeline_id", pipelineId);
      const query = applyCrmFilterQuery(base, CRM_MODULE_REGISTRY.deals, options);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CrmDeal[];
    },
  });
}

export function useCrmPipelines() {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-pipelines", companyId, user?.id],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.from("crm_pipelines").select("*")
        .eq("company_id", companyId).eq("is_active", true)
        .order("is_default", { ascending: false }).order("name", { ascending: true });
      if (error) throw error;
      return (data ?? []) as CrmPipeline[];
    },
  });
}

export function useCrmPipelineStages(pipelineId?: string) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-pipeline-stages", companyId, user?.id, pipelineId ?? "all"],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      let query = supabase.from("crm_pipeline_stages").select("*")
        .eq("company_id", companyId).eq("is_active", true)
        .order("position", { ascending: true });
      if (pipelineId) query = query.eq("pipeline_id", pipelineId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CrmPipelineStage[];
    },
  });
}

export function useCrmDealStageHistory(dealId?: string) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-deal-stage-history", companyId, user?.id, dealId ?? null],
    enabled: Boolean(companyId && user && dealId),
    queryFn: async () => {
      if (!companyId || !dealId) throw new Error("An active company and deal are required.");
      const { data, error } = await supabase.from("crm_deal_stage_history").select("*")
        .eq("company_id", companyId).eq("deal_id", dealId)
        .order("changed_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? []) as CrmDealStageHistory[];
    },
  });
}

export function useCreateCrmDeal() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CrmDealCreateInput) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.from("crm_deals")
        .insert({ ...input, company_id: companyId }).select("*").single();
      if (error) throw error;
      return data as CrmDeal;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-deals", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-stage-history", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-pipeline-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-date-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-stage-ageing-metrics", companyId] });
    },
  });
}

export function useUpdateCrmDeal() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: CrmDealUpdateInput) => {
      if (!companyId) throw new Error("An active company is required.");
      if (patch.account_id) {
        const { data: currentDeal, error: currentDealError } = await supabase.from("crm_deals")
          .select("account_id").eq("id", id).eq("company_id", companyId).maybeSingle();
        if (currentDealError) throw currentDealError;
        if (!currentDeal) throw new Error("Deal not found or unavailable.");
        if (currentDeal.account_id !== patch.account_id) {
          const { count, error: activityCountError } = await supabase.from("crm_activities")
            .select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("deal_id", id);
          if (activityCountError) throw activityCountError;
          if ((count ?? 0) > 0) {
            throw new Error("The customer account cannot be changed after activities have been linked to this deal. This preserves the account history of those interactions.");
          }
        }
      }
      const { data, error } = await supabase.from("crm_deals").update(patch)
        .eq("id", id).eq("company_id", companyId).select("*").single();
      if (error) throw error;
      return data as CrmDeal;
    },
    onSuccess: (_deal, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-deals", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-detail", companyId, variables.id] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-timeline", companyId, variables.id] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-pipeline-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-date-metrics", companyId] });
    },
  });
}

export function useMoveCrmDealStage() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ dealId, stageId, reason, completedChecklistKeys }: { dealId: string; stageId: string; reason?: string; completedChecklistKeys?: string[] }) => {
      const { data, error } = await supabase.rpc("crm_move_deal_stage", {
        p_deal_id: dealId,
        p_stage_id: stageId,
        p_change_reason: reason ?? null,
        p_completed_checklist_keys: completedChecklistKeys ?? [],
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-deals", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-stage-history", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-detail", companyId, variables.dealId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-timeline", companyId, variables.dealId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-pipeline-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-date-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-stage-ageing-metrics", companyId] });
    },
  });
}

export function useCreateCrmPipeline() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.rpc("crm_create_pipeline", {
        p_company_id: companyId,
        p_name: name,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-pipelines", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-pipeline-stages", companyId] });
    },
  });
}

export function useSetDefaultCrmPipeline() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pipelineId: string) => {
      const { error } = await supabase.rpc("crm_set_default_pipeline", { p_pipeline_id: pipelineId });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["crm-pipelines", companyId] }),
  });
}

export function useReorderCrmPipelineStages() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ pipelineId, stageIds }: { pipelineId: string; stageIds: string[] }) => {
      const { error } = await supabase.rpc("crm_reorder_pipeline_stages", {
        p_pipeline_id: pipelineId,
        p_stage_ids: stageIds,
      });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["crm-pipeline-stages", companyId] }),
  });
}

export function useCreateCrmPipelineStage() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CrmPipelineStageCreateInput) => {
      const { data, error } = await supabase.from("crm_pipeline_stages").insert(input).select("*").single();
      if (error) throw error;
      return data as CrmPipelineStage;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-pipeline-stages", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-pipelines", companyId] });
    },
  });
}

export function useUpdateCrmPipelineStage() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name, probability }: { id: string; name: string; probability: number }) => {
      const { data, error } = await supabase.from("crm_pipeline_stages")
        .update({ name, probability }).eq("id", id).eq("company_id", companyId!)
        .select("*").single();
      if (error) throw error;
      return data as CrmPipelineStage;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-pipeline-stages", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-pipeline-metrics", companyId] });
    },
  });
}

export function useCrmPipelineBoardPreferences(pipelineId?: string) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-pipeline-board-preferences", companyId, user?.id, pipelineId ?? ""],
    enabled: Boolean(companyId && user && pipelineId),
    queryFn: async (): Promise<CrmPipelineBoardPreference | null> => {
      if (!companyId || !user || !pipelineId) return null;
      const { data, error } = await supabase.from("crm_pipeline_board_preferences")
        .select("*").eq("company_id", companyId).eq("pipeline_id", pipelineId).eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      return data as CrmPipelineBoardPreference | null;
    },
  });
}

export function useSaveCrmPipelineBoardPreferences() {
  const { companyId, user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ pipelineId, cardFields }: { pipelineId: string; cardFields: CrmPipelineBoardPreference["card_fields"] }) => {
      if (!companyId || !user) throw new Error("Authentication and an active company are required.");
      const { data, error } = await supabase.from("crm_pipeline_board_preferences")
        .upsert({ company_id: companyId, pipeline_id: pipelineId, user_id: user.id, card_fields: cardFields, updated_at: new Date().toISOString() }, { onConflict: "company_id,pipeline_id,user_id" })
        .select("*").single();
      if (error) throw error;
      return data as CrmPipelineBoardPreference;
    },
    onSuccess: (_data, variables) => queryClient.invalidateQueries({ queryKey: ["crm-pipeline-board-preferences", companyId, user?.id, variables.pipelineId] }),
  });
}

export function useCrmPipelineStageRequirements(pipelineId?: string) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-pipeline-stage-requirements", companyId, user?.id, pipelineId ?? ""],
    enabled: Boolean(companyId && user && pipelineId),
    queryFn: async (): Promise<CrmPipelineStageRequirement[]> => {
      if (!companyId || !pipelineId) return [];
      const { data, error } = await supabase.from("crm_pipeline_stage_requirements")
        .select("*").eq("company_id", companyId).eq("pipeline_id", pipelineId);
      if (error) throw error;
      return (data ?? []) as CrmPipelineStageRequirement[];
    },
  });
}

export function useSaveCrmPipelineStageRequirements() {
  const { companyId, user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ pipelineId, stageId, requiredFields, checklistItems }: {
      pipelineId: string;
      stageId: string;
      requiredFields: CrmStageRequiredField[];
      checklistItems: CrmPipelineStageChecklistItem[];
    }) => {
      if (!companyId || !user) throw new Error("Authentication and an active company are required.");
      const { data, error } = await supabase.from("crm_pipeline_stage_requirements")
        .upsert({ company_id: companyId, pipeline_id: pipelineId, stage_id: stageId, required_fields: requiredFields, checklist_items: checklistItems, updated_by: user.id }, { onConflict: "stage_id" })
        .select("*").single();
      if (error) throw error;
      return data as CrmPipelineStageRequirement;
    },
    onSuccess: (_data, variables) => queryClient.invalidateQueries({ queryKey: ["crm-pipeline-stage-requirements", companyId, user?.id, variables.pipelineId] }),
  });
}

export function useCrmDealStageAgeingMetrics(pipelineId?: string) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-deal-stage-ageing-metrics", companyId, user?.id, pipelineId ?? ""],
    enabled: Boolean(companyId && user && pipelineId),
    staleTime: 30_000,
    queryFn: async (): Promise<CrmDealStageAgeingMetric[]> => {
      if (!companyId || !pipelineId) return [];
      const { data, error } = await supabase.from("crm_deal_stage_ageing_metrics")
        .select("*").eq("company_id", companyId).eq("pipeline_id", pipelineId);
      if (error) throw error;
      return (data ?? []) as CrmDealStageAgeingMetric[];
    },
  });
}
