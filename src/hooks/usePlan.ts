import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CompanyPlanRow, PlanPaymentRow, PlanPricesRow } from "@/integrations/supabase/appSchema";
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

/** Every company’s plan. Only the software owner gets any rows. */
export function useAllPlans() {
  return useQuery({
    queryKey: ["all_plans"],
    queryFn: async (): Promise<Map<string, CompanyPlanRow>> => {
      const { data, error } = await supabase.from("company_plans").select("company_id,plan,renews_on,trial_started_at,trial_ends_at,chosen_at,updated_at");
      if (error) throw error;
      return new Map((data ?? []).map((row) => [row.company_id, row]));
    },
  });
}

export function useCompanyPlanPayments(companyId: string) {
  return useQuery({
    queryKey: ["all_plans", "payments", companyId],
    queryFn: async (): Promise<PlanPaymentRow[]> => {
      const { data, error } = await supabase.from("plan_payments").select("id,company_id,plan,amount,paid_on,covers_until,note")
        .eq("company_id", companyId).order("paid_on", { ascending: false }).order("created_at", { ascending: false }).limit(5);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export type PlanChange =
  | { kind: "set"; companyId: string; plan: "basic" | "pro" | "trial"; renewsOn: string | null }
  | { kind: "payment"; id: string; companyId: string; plan: "basic" | "pro"; amount: number; paidOn: string; coversUntil: string; note: string };

export function useChangePlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: PlanChange) => {
      const { error } = change.kind === "set"
        ? await supabase.rpc("owner_set_company_plan", { p_company_id: change.companyId, p_plan: change.plan, p_renews_on: change.renewsOn })
        : await supabase.rpc("owner_record_plan_payment", {
          p_id: change.id, p_company_id: change.companyId, p_plan: change.plan, p_amount: change.amount, p_paid_on: change.paidOn, p_covers_until: change.coversUntil, p_note: change.note || null,
        });
      if (error) throw error;
    },
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ["all_plans"] }), queryClient.invalidateQueries({ queryKey: ["plan"] })]),
  });
}

export function useSavePlanPrices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (prices: PlanPricesRow) => {
      const { error } = await supabase.rpc("owner_save_plan_prices", {
        p_basic_setup: prices.basic_setup, p_basic_year: prices.basic_year, p_pro_month: prices.pro_month, p_pro_year: prices.pro_year, p_shown: prices.shown_to_customers,
      });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["plan-prices"] }),
  });
}
