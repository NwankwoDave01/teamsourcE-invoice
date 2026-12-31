import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { canManageAccounting } from "@/lib/accounting/chartOfAccounts";
import { getActiveBankAccounts, getVatAccounts } from "@/lib/accounting/bankAccounts";
import { getLedger } from "@/lib/accounting/ledger";

function useCompanyQuery<T>(name: string, load: (companyId: string) => Promise<T>) {
  const { companyId, roles } = useAuth();
  return useQuery({
    queryKey: ["accounting", name, companyId],
    enabled: Boolean(companyId) && canManageAccounting(roles),
    queryFn: () => load(companyId as string),
  });
}

export const useLedger = () => useCompanyQuery("ledger", getLedger);
export const useBankAccounts = () => useCompanyQuery("bank-accounts", getActiveBankAccounts);
export const useVatAccounts = () => useCompanyQuery("vat-accounts", getVatAccounts);

/** Names for “written by”. Only company admins may read them, so everyone else sees just their own entries named. */
export function useEntryPeople() {
  const { companyId, user, roles } = useAuth();
  const people = useQuery({
    queryKey: ["accounting", "people", companyId],
    enabled: Boolean(companyId) && roles.includes("company_admin"),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("crm_list_members", { _company_id: companyId as string });
      if (error) throw error;
      return new Map((data ?? []).map((row) => [row.user_id, row.display_name]));
    },
  });
  return (id: string | null | undefined) => !id ? null : id === user?.id ? "you" : people.data?.get(id) ?? null;
}
