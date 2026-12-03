import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import {
  approveJournal,
  closeFiscalYear,
  createAccountingPeriod,
  createFiscalYear,
  createJournal,
  getAccountingAudit,
  getAccountingJournals,
  getAccountingJournal,
  getAccountingJournalLines,
  getAccountingPeriods,
  getAccountingSettings,
  getActivePostableAccounts,
  getFiscalYears,
  postJournal,
  rejectJournal,
  reverseJournal,
  setAccountingPeriodStatus,
  submitJournal,
  updateAccountingSettings,
  updateDraftJournal,
  type JournalDraft,
  type JournalListFilters,
  type SettingsUpdate,
} from "@/lib/accounting/operations";

const setupKey = (name: string, companyId: string | null) => ["accounting", name, companyId] as const;
export const journalListKey = (companyId: string | null) => ["accounting-journals", companyId] as const;
export const journalDetailKey = (companyId: string | null, journalId: string | undefined) => ["accounting-journal", companyId, journalId] as const;

function isAllowed(roles: readonly string[]) {
  return roles.includes("company_admin") || roles.includes("finance_officer");
}

function requireCompany(companyId: string | null, roles: readonly string[]): string {
  if (!companyId) throw new Error("An active company is required.");
  if (!isAllowed(roles)) throw new Error("You do not have permission to manage Accounting.");
  return companyId;
}

function useSetupQuery<T>(name: string, load: (companyId: string) => Promise<T>) {
  const { companyId, roles } = useAuth();
  return useQuery({
    queryKey: setupKey(name, companyId),
    enabled: Boolean(companyId) && isAllowed(roles),
    queryFn: () => {
      if (!companyId) throw new Error("An active company is required.");
      return load(companyId);
    },
  });
}

export const useAccountingSettings = () => useSetupQuery("settings", getAccountingSettings);
export const useAccountingFiscalYears = () => useSetupQuery("fiscal-years", getFiscalYears);
export const useAccountingPeriods = () => useSetupQuery("periods", getAccountingPeriods);
export const usePostableAccounts = () => useSetupQuery("postable-accounts", getActivePostableAccounts);

export function useAccountingJournals(filters: JournalListFilters) {
  const { companyId, roles } = useAuth();
  return useQuery({
    queryKey: [...journalListKey(companyId), filters],
    enabled: Boolean(companyId) && isAllowed(roles),
    queryFn: () => {
      if (!companyId) throw new Error("An active company is required.");
      return getAccountingJournals(companyId, filters);
    },
  });
}

export function useAccountingJournal(journalId: string | undefined) {
  const { companyId, roles } = useAuth();
  return useQuery({
    queryKey: journalDetailKey(companyId, journalId),
    enabled: Boolean(companyId && journalId) && isAllowed(roles),
    queryFn: async () => {
      if (!companyId || !journalId) throw new Error("A company and journal are required.");
      const [journal, lines] = await Promise.all([
        getAccountingJournal(companyId, journalId),
        getAccountingJournalLines(companyId, journalId),
      ]);
      if (!journal) throw new Error("Journal not found in the active company.");
      try {
        const audit = await getAccountingAudit(companyId, journalId);
        return { journal, lines, audit, auditError: null as Error | null };
      } catch (error) {
        return { journal, lines, audit: [], auditError: error instanceof Error ? error : new Error("Audit history is unavailable.") };
      }
    },
  });
}

const invalidateSetup = (queryClient: ReturnType<typeof useQueryClient>, companyId: string | null, names: string[]) => {
  for (const name of names) void queryClient.invalidateQueries({ queryKey: setupKey(name, companyId) });
};
const invalidateJournals = (queryClient: ReturnType<typeof useQueryClient>, companyId: string | null, journalId?: string) => {
  void queryClient.invalidateQueries({ queryKey: journalListKey(companyId) });
  if (journalId) void queryClient.invalidateQueries({ queryKey: journalDetailKey(companyId, journalId) });
};

export function useUpdateAccountingSettings() {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SettingsUpdate) => updateAccountingSettings(requireCompany(companyId, roles), input),
    onSuccess: () => invalidateSetup(queryClient, companyId, ["settings"]),
  });
}

export function useCreateFiscalYear() {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { p_name: string; p_starts_on: string; p_ends_on: string }) => createFiscalYear(requireCompany(companyId, roles), input),
    onSuccess: () => invalidateSetup(queryClient, companyId, ["fiscal-years", "periods"]),
  });
}

export function useCloseFiscalYear() {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fiscalYearId: string) => closeFiscalYear(requireCompany(companyId, roles), fiscalYearId),
    onSuccess: () => invalidateSetup(queryClient, companyId, ["fiscal-years"]),
  });
}

export function useCreateAccountingPeriod() {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { p_fiscal_year_id: string; p_name: string; p_starts_on: string; p_ends_on: string }) => createAccountingPeriod(requireCompany(companyId, roles), input),
    onSuccess: () => invalidateSetup(queryClient, companyId, ["periods"]),
  });
}

export function useSetAccountingPeriodStatus() {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ periodId, status }: { periodId: string; status: Parameters<typeof setAccountingPeriodStatus>[2] }) => setAccountingPeriodStatus(requireCompany(companyId, roles), periodId, status),
    onSuccess: () => invalidateSetup(queryClient, companyId, ["periods"]),
  });
}

function useJournalMutation<TInput>(execute: (companyId: string, input: TInput) => Promise<void>) {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => execute(requireCompany(companyId, roles), input),
    onSuccess: (_data, input) => {
      const journalId = input && typeof input === "object" && "journalId" in input
        ? String(input.journalId)
        : undefined;
      invalidateJournals(queryClient, companyId, journalId);
    },
  });
}

export function useCreateJournal() {
  const { companyId, roles } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (draft: JournalDraft) => createJournal(requireCompany(companyId, roles), draft),
    onSuccess: () => invalidateJournals(queryClient, companyId),
  });
}
export function useUpdateDraftJournal() {
  return useJournalMutation<{ journalId: string; draft: JournalDraft }>((companyId, input) => updateDraftJournal(companyId, input.journalId, input.draft));
}
export function useSubmitJournal() {
  return useJournalMutation<{ journalId: string }>((companyId, input) => submitJournal(companyId, input.journalId));
}
export function useApproveJournal() {
  return useJournalMutation<{ journalId: string }>((companyId, input) => approveJournal(companyId, input.journalId));
}
export function useRejectJournal() {
  return useJournalMutation<{ journalId: string; reason: string }>((companyId, input) => rejectJournal(companyId, input.journalId, input.reason));
}
export function usePostJournal() {
  return useJournalMutation<{ journalId: string }>((companyId, input) => postJournal(companyId, input.journalId));
}
export function useReverseJournal() {
  return useJournalMutation<{ journalId: string; p_reversal_date: string; p_period_id: string; p_reason: string }>((companyId, input) => reverseJournal(companyId, input.journalId, {
    p_reversal_date: input.p_reversal_date,
    p_period_id: input.p_period_id,
    p_reason: input.p_reason,
  }));
}
