import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { PlanPricesRow } from "@/integrations/supabase/appSchema";
import type { PlanState } from "@/lib/plan";

/** Until the plans update is live there is nothing to limit, so every company keeps everything. */
const EVERYTHING: PlanState = { pro: true, plan: "pro", renews_on: null, trial_ends_at: null, trial_used: true };

/** What this company may use. The database enforces it; this only decides what to show. */
export function usePlan() {
  const { companyId } = useAuth();
  const query = useQuery({
    queryKey: ["plan", companyId],
    enabled: Boolean(companyId),
    staleTime: 60_000,
    // A trial can end while the app is open.
    refetchInterval: 10 * 60_000,
    queryFn: async (): Promise<PlanState> => {
      const { data, error } = await supabase.rpc("company_plan_state", { p_company_id: companyId! });
      if (error?.code === "PGRST202") return EVERYTHING;
      if (error) throw error;
      return data as unknown as PlanState;
    },
  });
  // `locked` is a known Basic: Pro parts stay in sight, marked Pro. While we do not know yet, nothing is marked.
  return { state: query.data, pro: query.data?.pro ?? false, locked: query.data ? !query.data.pro : false, isLoading: query.isLoading, isError: query.isError && !query.data, refetch: query.refetch };
}

export function useStartTrial() {
  const { companyId, refreshMembership } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("company_start_pro_trial", { p_company_id: companyId! });
      if (error) throw error;
    },
    // Sales and accounting answers saved while on Basic are empty, so everything is asked again.
    onSuccess: () => { void refreshMembership(); return queryClient.invalidateQueries(); },
  });
}

/** Null while prices are not shown to customers. */
export function usePlanPrices() {
  return useQuery({
    queryKey: ["plan-prices"],
    queryFn: async (): Promise<PlanPricesRow | null> => {
      const { data, error } = await supabase.from("plan_prices").select("basic_setup,basic_year,pro_month,pro_year,shown_to_customers").maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}
