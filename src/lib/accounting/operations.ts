import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type {
  AccountingAuditEntry,
  AccountingFiscalYear,
  AccountingJournalEntry,
  AccountingJournalLine,
  AccountingJournalStatus,
  AccountingPeriod,
  AccountingPeriodStatus,
  AccountingSettings,
} from "@/integrations/supabase/appSchema";
import type { AccountingChartAccount } from "@/integrations/supabase/appSchema";

export const JOURNAL_STATUSES: readonly AccountingJournalStatus[] = [
  "draft", "submitted", "approved", "rejected", "posted", "reversed",
];
export const PERIOD_STATUSES: readonly AccountingPeriodStatus[] = ["open", "closed", "locked"];
export const FISCAL_YEAR_STATUSES = ["open", "closed"] as const;
export type FiscalYearStatus = typeof FISCAL_YEAR_STATUSES[number];

export type JournalLineDraft = {
  account_id: string;
  description: string;
  debit: string;
  credit: string;
};

export type JournalDraft = {
  journal_date: string;
  period_id: string;
  description: string;
  reference: string;
  currency: string;
  lines: JournalLineDraft[];
};

export type JournalListFilters = {
  search: string;
  status: "all" | AccountingJournalStatus;
  fromDate: string;
  toDate: string;
  page: number;
  pageSize: number;
};

export type AccountingMutationError = Error & { code?: string };

function throwOnError(error: { message: string; code?: string } | null): void {
  if (!error) return;
  const requestError = new Error(error.message) as AccountingMutationError;
  requestError.code = error.code;
  throw requestError;
}

export async function getAccountingSettings(companyId: string): Promise<AccountingSettings | null> {
  const { data, error } = await supabase.from("accounting_settings")
    .select("*").eq("company_id", companyId).maybeSingle();
  throwOnError(error);
  return data;
}

export async function getFiscalYears(companyId: string): Promise<AccountingFiscalYear[]> {
  const { data, error } = await supabase.from("accounting_fiscal_years")
    .select("*").eq("company_id", companyId).order("starts_on", { ascending: false });
  throwOnError(error);
  return data ?? [];
}

export async function getAccountingPeriods(companyId: string): Promise<AccountingPeriod[]> {
  const { data, error } = await supabase.from("accounting_periods")
    .select("*").eq("company_id", companyId).order("starts_on");
  throwOnError(error);
  return data ?? [];
}

export async function getAccountingJournals(companyId: string, filters: JournalListFilters) {
  let query = supabase.from("accounting_journal_entries")
    .select("*", { count: "exact" })
    .eq("company_id", companyId);
  if (filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.fromDate) query = query.gte("journal_date", filters.fromDate);
  if (filters.toDate) query = query.lte("journal_date", filters.toDate);
  const search = filters.search.trim();
  if (search) {
    const escaped = search.replace(/[\\"(),]/g, "\\$&");
    query = query.or(`description.ilike."%${escaped}%",reference.ilike."%${escaped}%"`);
  }
  const start = filters.page * filters.pageSize;
  const { data, error, count } = await query
    .order("journal_date", { ascending: false })
    .range(start, start + filters.pageSize - 1);
  throwOnError(error);
  return { rows: data ?? [], count: count ?? 0 };
}

export async function getAccountingJournal(companyId: string, journalId: string): Promise<AccountingJournalEntry | null> {
  const { data, error } = await supabase.from("accounting_journal_entries")
    .select("*").eq("company_id", companyId).eq("id", journalId).maybeSingle();
  throwOnError(error);
  return data;
}

export async function getAccountingJournalLines(companyId: string, journalId: string): Promise<AccountingJournalLine[]> {
  let missingColumnError: { message: string; code?: string } | null = null;
  for (const foreignKey of ["journal_id", "journal_entry_id"] as const) {
    const { data, error } = await supabase.from("accounting_journal_lines")
      .select("*").eq("company_id", companyId).eq(foreignKey, journalId);
    if (!error) return data ?? [];
    if (error.code !== "42703" && !/column .* does not exist/i.test(error.message)) throwOnError(error);
    missingColumnError = error;
  }
  throwOnError(missingColumnError);
  return [];
}

export async function getAccountingAudit(companyId: string, journalId: string): Promise<AccountingAuditEntry[]> {
  const { data, error } = await supabase.from("accounting_audit_log")
    .select("*").eq("company_id", companyId).eq("entity_id", journalId)
    .order("created_at", { ascending: false }).limit(100);
  throwOnError(error);
  return data ?? [];
}

export async function getActivePostableAccounts(companyId: string): Promise<AccountingChartAccount[]> {
  const { data, error } = await supabase.from("accounting_chart_of_accounts")
    .select("*").eq("company_id", companyId).eq("is_active", true)
    .eq("allow_manual_posting", true).eq("is_control_account", false)
    .order("account_code");
  throwOnError(error);
  return data ?? [];
}

export type SettingsUpdate = {
  p_base_currency?: string;
  p_decimal_places?: number;
  p_require_separate_approver?: boolean;
};

export async function updateAccountingSettings(companyId: string, input: SettingsUpdate): Promise<void> {
  const { error } = await supabase.rpc("accounting_update_settings", { p_company_id: companyId, ...input });
  throwOnError(error);
}

export async function createFiscalYear(companyId: string, input: { p_name: string; p_starts_on: string; p_ends_on: string }): Promise<void> {
  const { error } = await supabase.rpc("accounting_create_fiscal_year", { p_company_id: companyId, ...input });
  throwOnError(error);
}

export async function closeFiscalYear(companyId: string, fiscalYearId: string): Promise<void> {
  const { error } = await supabase.rpc("accounting_close_fiscal_year", {
    p_company_id: companyId,
    p_fiscal_year_id: fiscalYearId,
  });
  throwOnError(error);
}

export async function createAccountingPeriod(companyId: string, input: {
  p_fiscal_year_id: string;
  p_name: string;
  p_starts_on: string;
  p_ends_on: string;
}): Promise<void> {
  const { error } = await supabase.rpc("accounting_create_period", { p_company_id: companyId, ...input });
  throwOnError(error);
}

export async function setAccountingPeriodStatus(companyId: string, periodId: string, status: AccountingPeriodStatus): Promise<void> {
  const { error } = await supabase.rpc("accounting_set_period_status", {
    p_company_id: companyId,
    p_period_id: periodId,
    p_status: status,
  });
  throwOnError(error);
}

function toMinorUnits(value: string, decimalPlaces: number): bigint | null {
  const normalized = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimalPlaces) return null;
  const scale = 10n ** BigInt(decimalPlaces);
  return BigInt(whole) * scale + BigInt((fraction + "0".repeat(decimalPlaces)).slice(0, decimalPlaces) || "0");
}

export function calculateJournalLines(lines: readonly JournalLineDraft[], decimalPlaces: number) {
  const errors = lines.map((line) => {
    const debit = toMinorUnits(line.debit || "0", decimalPlaces);
    const credit = toMinorUnits(line.credit || "0", decimalPlaces);
    if (!line.account_id) return "Choose an account.";
    if (debit === null || credit === null) return `Enter valid amounts with no more than ${decimalPlaces} decimal places.`;
    if (debit < 0n || credit < 0n) return "Amounts cannot be negative.";
    if ((debit > 0n) === (credit > 0n)) return "Enter a positive debit or credit, but not both.";
    return null;
  });
  const debitTotal = lines.reduce((total, line) => total + (toMinorUnits(line.debit || "0", decimalPlaces) ?? 0n), 0n);
  const creditTotal = lines.reduce((total, line) => total + (toMinorUnits(line.credit || "0", decimalPlaces) ?? 0n), 0n);
  const difference = debitTotal - creditTotal;
  const divisor = 10 ** decimalPlaces;
  return {
    errors,
    debitMinor: debitTotal,
    creditMinor: creditTotal,
    differenceMinor: difference,
    debitTotal: Number(debitTotal) / divisor,
    creditTotal: Number(creditTotal) / divisor,
    difference: Number(difference) / divisor,
    balanced: difference === 0n,
    valid: lines.length >= 2 && lines.length <= 500 && errors.every((error) => error === null) && difference === 0n,
  };
}

export function validateJournalDraft(
  draft: JournalDraft,
  accounts: readonly AccountingChartAccount[],
  periods: readonly AccountingPeriod[],
  companyId: string,
  decimalPlaces: number,
) {
  const errors: string[] = [];
  if (!draft.journal_date) errors.push("Journal date is required.");
  if (!draft.description.trim()) errors.push("Description is required.");
  const period = periods.find((item) => item.id === draft.period_id && item.company_id === companyId);
  if (!period) errors.push("Choose an accounting period for this company.");
  else if (period.status !== "open") errors.push("The selected accounting period is not open.");
  else if (draft.journal_date < period.starts_on || draft.journal_date > period.ends_on) errors.push("Journal date must be within the selected open period.");
  const lineTotals = calculateJournalLines(draft.lines, decimalPlaces);
  if (draft.lines.length < 2) errors.push("A journal needs at least two lines.");
  if (draft.lines.length > 500) errors.push("A journal cannot exceed 500 lines.");
  if (!lineTotals.balanced) errors.push("Debits and credits must balance.");
  draft.lines.forEach((line, index) => {
    if (lineTotals.errors[index]) errors.push(`Line ${index + 1}: ${lineTotals.errors[index]}`);
    const account = accounts.find((item) => item.id === line.account_id);
    if (!account || account.company_id !== companyId || !account.is_active || !account.allow_manual_posting || account.is_control_account) {
      errors.push(`Line ${index + 1}: choose an active, manually postable account in this company.`);
    }
  });
  return { errors, lineTotals, valid: errors.length === 0 };
}

export function journalLinesPayload(lines: readonly JournalLineDraft[]): Json {
  return lines.map((line) => ({
    account_id: line.account_id,
    ...(line.description.trim() ? { description: line.description.trim() } : {}),
    debit: Number(line.debit || 0),
    credit: Number(line.credit || 0),
  }));
}

export async function createJournal(companyId: string, draft: JournalDraft): Promise<void> {
  const { error } = await supabase.rpc("accounting_create_journal", {
    p_company_id: companyId,
    p_journal_date: draft.journal_date,
    p_period_id: draft.period_id,
    p_description: draft.description.trim(),
    p_lines: journalLinesPayload(draft.lines),
    ...(draft.reference.trim() ? { p_reference: draft.reference.trim() } : {}),
    ...(draft.currency ? { p_currency: draft.currency } : {}),
  });
  throwOnError(error);
}

export async function updateDraftJournal(companyId: string, journalId: string, draft: JournalDraft): Promise<void> {
  const { error } = await supabase.rpc("accounting_update_draft_journal", {
    p_company_id: companyId,
    p_journal_id: journalId,
    p_journal_date: draft.journal_date,
    p_period_id: draft.period_id,
    p_description: draft.description.trim(),
    p_lines: journalLinesPayload(draft.lines),
    ...(draft.reference.trim() ? { p_reference: draft.reference.trim() } : {}),
  });
  throwOnError(error);
}

export async function submitJournal(companyId: string, journalId: string): Promise<void> {
  const { error } = await supabase.rpc("accounting_submit_journal", { p_company_id: companyId, p_journal_id: journalId });
  throwOnError(error);
}
export async function approveJournal(companyId: string, journalId: string): Promise<void> {
  const { error } = await supabase.rpc("accounting_approve_journal", { p_company_id: companyId, p_journal_id: journalId });
  throwOnError(error);
}
export async function rejectJournal(companyId: string, journalId: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("accounting_reject_journal", { p_company_id: companyId, p_journal_id: journalId, p_reason: reason });
  throwOnError(error);
}
export async function postJournal(companyId: string, journalId: string): Promise<void> {
  const { error } = await supabase.rpc("accounting_post_journal", { p_company_id: companyId, p_journal_id: journalId });
  throwOnError(error);
}
export async function reverseJournal(companyId: string, journalId: string, input: { p_reversal_date: string; p_period_id: string; p_reason: string }): Promise<void> {
  const { error } = await supabase.rpc("accounting_reverse_journal", {
    p_company_id: companyId,
    p_journal_id: journalId,
    ...input,
  });
  throwOnError(error);
}
