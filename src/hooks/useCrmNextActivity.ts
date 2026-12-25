import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmActivity, CrmActivitySearchRow } from "@/integrations/supabase/appSchema";

/** Earliest open activity with a due date, as useCrmDealNextAction does for deals. Read-only; row access is enforced by the server. */
export function useCrmNextActivity(column: "contact_id" | "customer_id", recordId: string | undefined) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "next", column, recordId],
    enabled: Boolean(companyId && user && recordId),
    queryFn: async (): Promise<CrmActivity | null> => {
      const { data, error } = await supabase.from("crm_activities").select("*")
        .eq("company_id", companyId!).eq(column, recordId!)
        .is("completed_at", null).not("due_at", "is", null)
        .order("due_at", { ascending: true }).limit(1).maybeSingle();
      if (error) throw error;
      return data as CrmActivity | null;
    },
  });
}

export function useCrmAccountActivities(accountId: string | undefined) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "account", accountId],
    enabled: Boolean(companyId && user && accountId),
    queryFn: async (): Promise<CrmActivity[]> => {
      const { data, error } = await supabase.from("crm_activities").select("*")
        .eq("company_id", companyId!).eq("customer_id", accountId!)
        .order("created_at", { ascending: false }).limit(25);
      if (error) throw error;
      return (data ?? []) as CrmActivity[];
    },
  });
}

/** The signed-in person's own open activities with a due date, soonest first. */
export function useMyCrmActivities(limit = 6) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, "mine", limit],
    enabled: Boolean(companyId && user),
    queryFn: async (): Promise<CrmActivitySearchRow[]> => {
      const { data, error } = await supabase.from("crm_activities_search").select("*")
        .eq("company_id", companyId!).eq("assigned_user_id", user!.id)
        .is("completed_at", null).not("due_at", "is", null)
        .order("due_at", { ascending: true }).limit(limit);
      if (error) throw error;
      return (data ?? []) as CrmActivitySearchRow[];
    },
  });
}
