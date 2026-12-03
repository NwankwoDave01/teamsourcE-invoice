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
  decimal_places: number;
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
  const { data, error } = await supabase.from("accounting_journal_lines")
    .select("*").eq("company_id", companyId).eq("journal_entry_id", journalId);
  throwOnError(error);
  return data ?? [];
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

function toMinorUnits(value: string, decimalPlaces: number, allowExponent = false): bigint | null {
  if (!Number.isInteger(decimalPlaces) || decimalPlaces < 0) return null;
  const normalized = value.trim();
  const pattern = allowExponent
    ? /^(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/
    : /^(\d+)(?:\.(\d*))?$/;
  const match = pattern.exec(normalized);
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (!allowExponent && fraction.length > decimalPlaces) return null;
  const exponent = match[3] ? Number(match[3]) : 0;
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 308) return null;
  const digits = BigInt(`${match[1]}${fraction}` || "0");
  const scalePower = decimalPlaces - fraction.length + exponent;
  if (scalePower >= 0) return digits * (10n ** BigInt(scalePower));
  const divisor = 10n ** BigInt(-scalePower);
  if (digits % divisor !== 0n) return null;
  return digits / divisor;
}

type ParsedAmount = { minor: bigint | null; error: string | null };

function parseJournalAmount(value: string, decimalPlaces: number): ParsedAmount {
  const normalized = value.trim();
  if (!normalized) return { minor: 0n, error: null };
  if (normalized.startsWith("-")) return { minor: null, error: "Amounts cannot be negative." };
  if (!/^\d+(?:\.\d*)?$/.test(normalized)) return { minor: null, error: "Enter a valid non-negative amount." };
  const fraction = normalized.split(".")[1] ?? "";
  if (fraction.length > decimalPlaces) {
    return { minor: null, error: `Use no more than ${decimalPlaces} decimal places.` };
  }
  const minor = toMinorUnits(normalized, decimalPlaces);
  return minor === null
    ? { minor: null, error: "Enter a valid amount." }
    : { minor, error: null };
}

function formatMinorUnits(value: bigint, decimalPlaces: number): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const scale = 10n ** BigInt(decimalPlaces);
  const whole = (absolute / scale).toLocaleString();
  if (decimalPlaces === 0) return `${negative ? "-" : ""}${whole}`;
  const fraction = (absolute % scale).toString().padStart(decimalPlaces, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

export function calculateJournalLines(lines: readonly JournalLineDraft[], decimalPlaces: number) {
  const parsed = lines.map((line) => ({
    debit: parseJournalAmount(line.debit, decimalPlaces),
    credit: parseJournalAmount(line.credit, decimalPlaces),
  }));
  const errors = lines.map((line, index) => {
    const { debit, credit } = parsed[index];
    if (!line.account_id) return "Choose an account.";
    if (debit.error) return `Debit: ${debit.error}`;
    if (credit.error) return `Credit: ${credit.error}`;
    if (debit.minor === null || credit.minor === null) return "Enter valid debit and credit amounts.";
    if ((debit.minor > 0n) === (credit.minor > 0n)) return "Enter a positive debit or credit, but not both.";
    return null;
  });
  const debitTotal = parsed.reduce((total, line) => total + (line.debit.minor ?? 0n), 0n);
  const creditTotal = parsed.reduce((total, line) => total + (line.credit.minor ?? 0n), 0n);
  const difference = debitTotal - creditTotal;
  return {
    errors,
    debitMinor: debitTotal,
    creditMinor: creditTotal,
    differenceMinor: difference,
    debitTotal: formatMinorUnits(debitTotal, decimalPlaces),
    creditTotal: formatMinorUnits(creditTotal, decimalPlaces),
    difference: formatMinorUnits(difference, decimalPlaces),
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

function exactJsonNumber(value: string, decimalPlaces: number): number {
  const normalized = value.trim() || "0";
  const expectedMinor = parseJournalAmount(normalized, decimalPlaces).minor;
  if (expectedMinor === null) throw new Error("Journal amount is invalid at the configured decimal precision.");
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric)) throw new Error("Journal amount is outside the JSON numeric range.");
  const serialized = JSON.stringify(numeric);
  const serializedMinor = serialized === undefined ? null : toMinorUnits(serialized, decimalPlaces, true);
  if (serializedMinor === null || serializedMinor !== expectedMinor) {
    throw new Error("Journal amount cannot be represented exactly as a JSON number. Use a smaller amount or fewer significant digits.");
  }
  return numeric;
}

export function journalLinesPayload(lines: readonly JournalLineDraft[], decimalPlaces: number): Json {
  const totals = calculateJournalLines(lines, decimalPlaces);
  if (!totals.valid) throw new Error(totals.errors.find(Boolean) ?? "Journal lines must contain 2–500 valid, balanced lines.");
  return lines.map((line) => ({
    account_id: line.account_id,
    ...(line.description.trim() ? { description: line.description.trim() } : {}),
    debit: exactJsonNumber(line.debit, decimalPlaces),
    credit: exactJsonNumber(line.credit, decimalPlaces),
  }));
}

export async function createJournal(companyId: string, draft: JournalDraft): Promise<void> {
  const { error } = await supabase.rpc("accounting_create_journal", {
    p_company_id: companyId,
    p_journal_date: draft.journal_date,
    p_period_id: draft.period_id,
    p_description: draft.description.trim(),
    p_lines: journalLinesPayload(draft.lines, draft.decimal_places),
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
    p_lines: journalLinesPayload(draft.lines, draft.decimal_places),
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
