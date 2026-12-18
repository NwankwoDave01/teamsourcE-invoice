import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmDealPipelineMetric } from "@/integrations/supabase/appSchema";

export interface CrmDashboardMetrics {
  openLeadsCount: number;
  dueFollowupsCount: number;
  convertedLeadsCount: number;
  statusCounts: Record<string, number>;
  upcomingActivities: Array<{
    id: string;
    subject: string;
    activity_type: string;
    due_at: string;
  }>;
}

export function useCrmDashboardMetrics() {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-dashboard-metrics", companyId, user?.id],
    enabled: Boolean(companyId && user),
    staleTime: 15_000,
    queryFn: async (): Promise<CrmDashboardMetrics> => {
      if (!companyId) throw new Error("An active company is required.");
      const now = new Date().toISOString();
      const statusValues = ["New", "Contacted", "Qualified", "Unqualified", "Converted"] as const;

      const [open, due, converted, ...statusResults] = await Promise.all([
        supabase.from("crm_leads").select("id", { count: "exact", head: true })
          .eq("company_id", companyId).neq("status", "Converted").neq("status", "Unqualified"),
        supabase.from("crm_leads").select("id", { count: "exact", head: true })
          .eq("company_id", companyId).neq("status", "Converted").neq("status", "Unqualified")
          .not("follow_up_at", "is", null).lte("follow_up_at", now),
        supabase.from("crm_leads").select("id", { count: "exact", head: true })
          .eq("company_id", companyId).eq("status", "Converted"),
        ...statusValues.map((status) => supabase.from("crm_leads").select("id", { count: "exact", head: true })
          .eq("company_id", companyId).eq("status", status)),
      ]);

      const { data: upcomingRows, error: upcomingError } = await supabase.from("crm_activities")
        .select("id,subject,activity_type,due_at")
        .eq("company_id", companyId).is("completed_at", null).not("due_at", "is", null)
        .order("due_at", { ascending: true }).order("id", { ascending: true }).limit(5);
      const countErrors = [open.error, due.error, converted.error, ...statusResults.map((item) => item.error)].filter(Boolean);
      if (countErrors.length) throw countErrors[0];
      if (upcomingError) throw upcomingError;

      return {
        openLeadsCount: open.count ?? 0,
        dueFollowupsCount: due.count ?? 0,
        convertedLeadsCount: converted.count ?? 0,
        statusCounts: Object.fromEntries(statusValues.map((status, index) => [status, statusResults[index].count ?? 0])),
        upcomingActivities: (upcomingRows ?? []).flatMap((row) => row.due_at ? [{ ...row, due_at: row.due_at }] : []),
      };
    },
  });
}

export function useCrmDealPipelineMetrics(pipelineId?: string) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-deal-pipeline-metrics", companyId, user?.id, pipelineId ?? "all"],
    enabled: Boolean(companyId && user),
    staleTime: 15_000,
    queryFn: async (): Promise<CrmDealPipelineMetric[]> => {
      if (!companyId) throw new Error("An active company is required.");
      let query = supabase.from("crm_deal_pipeline_metrics").select("*").eq("company_id", companyId);
      if (pipelineId) query = query.eq("pipeline_id", pipelineId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CrmDealPipelineMetric[];
    },
  });
}

export function useCrmDealDateMetrics(pipelineId: string | undefined, openStageIds: string[]) {
  const { companyId, user } = useAuth();
  const normalizedStageIds = [...openStageIds].sort();

  return useQuery({
    queryKey: ["crm-deal-date-metrics", companyId, user?.id, pipelineId ?? "", normalizedStageIds],
    enabled: Boolean(companyId && user && pipelineId && normalizedStageIds.length),
    staleTime: 15_000,
    queryFn: async () => {
      if (!companyId || !pipelineId || normalizedStageIds.length === 0) return { closeSoon: 0, overdue: 0 };
      const today = new Date();
      const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      const todayKey = dateKey(today);
      const closeLimit = new Date(today);
      closeLimit.setDate(closeLimit.getDate() + 30);
      const closeLimitKey = dateKey(closeLimit);
      const [closeSoon, overdue] = await Promise.all([
        supabase.from("crm_deals").select("id", { count: "exact", head: true })
          .eq("company_id", companyId).eq("pipeline_id", pipelineId).in("stage_id", normalizedStageIds)
          .gte("expected_close_date", todayKey).lte("expected_close_date", closeLimitKey),
        supabase.from("crm_deals").select("id", { count: "exact", head: true })
          .eq("company_id", companyId).eq("pipeline_id", pipelineId).in("stage_id", normalizedStageIds)
          .not("expected_close_date", "is", null).lt("expected_close_date", todayKey),
      ]);
      if (closeSoon.error) throw closeSoon.error;
      if (overdue.error) throw overdue.error;
      return { closeSoon: closeSoon.count ?? 0, overdue: overdue.count ?? 0 };
    },
  });
}
