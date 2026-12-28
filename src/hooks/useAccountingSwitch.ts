import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingSettings } from "@/hooks/useAccountingOperations";
import { getWaiting, setAccountingEnabled } from "@/lib/accounting/waiting";

/** Whether this company uses accounting. Invoicing never depends on the answer. */
export function useAccountingSwitch() {
  const { data, isLoading, isError, refetch } = useAccountingSettings();
  return { on: Boolean(data) && data?.accounting_enabled !== false, isLoading, isError, refetch };
}

export function useSetAccountingEnabled() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => {
      if (!companyId) throw new Error("Choose a company first.");
      return setAccountingEnabled(companyId, enabled);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["accounting"] }),
  });
}

export function useWaitingForAccounting(enabled = true) {
  const { companyId } = useAuth();
  return useQuery({
    queryKey: ["accounting", "waiting", companyId],
    enabled: Boolean(companyId) && enabled,
    // The accounts are filled in the background, so the list changes by itself.
    refetchInterval: 30_000,
    queryFn: () => getWaiting(companyId as string),
  });
}
