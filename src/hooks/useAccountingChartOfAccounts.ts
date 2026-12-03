import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import {
  canManageAccounting,
  createChartAccount,
  listChartAccounts,
  updateChartAccount,
  type CreateChartAccountInput,
  type UpdateChartAccountInput,
} from "@/lib/accounting/chartOfAccounts";

export const chartOfAccountsQueryKey = (companyId: string | null) => [
  "accounting-chart-of-accounts",
  companyId,
] as const;

export function useChartOfAccounts(enabled = true) {
  const { companyId, roles } = useAuth();
  const permitted = canManageAccounting(roles);

  return useQuery({
    queryKey: chartOfAccountsQueryKey(companyId),
    enabled: enabled && permitted && Boolean(companyId),
    queryFn: () => {
      if (!companyId) throw new Error("An active company is required.");
      return listChartAccounts(companyId);
    },
  });
}

export function useCreateChartAccount() {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateChartAccountInput) => {
      if (!companyId) throw new Error("An active company is required.");
      if (!canManageAccounting(roles)) throw new Error("You do not have permission to manage accounts.");
      return createChartAccount(companyId, input);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: chartOfAccountsQueryKey(companyId) }),
  });
}

export function useUpdateChartAccount() {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ accountId, input }: { accountId: string; input: UpdateChartAccountInput }) => {
      if (!companyId) throw new Error("An active company is required.");
      if (!canManageAccounting(roles)) throw new Error("You do not have permission to manage accounts.");
      return updateChartAccount(companyId, accountId, input);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: chartOfAccountsQueryKey(companyId) }),
  });
}
