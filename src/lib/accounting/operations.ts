import Decimal from "decimal.js";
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
import type { YearPlan } from "@/lib/accounting/calendar";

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
  status: "all" | AccountingJournalStatus | readonly AccountingJournalStatus[];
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

export type JournalRow = AccountingJournalEntry & { amount: number };

/** The groups people see on the list, and the statuses each one gathers. */
export const JOURNAL_GROUPS = {
  approve: ["submitted", "approved"],
  drafts: ["draft", "rejected"],
  in: ["posted", "reversed"],
} as const satisfies Record<string, readonly AccountingJournalStatus[]>;

export async function getAccountingJournals(companyId: string, filters: JournalListFilters) {
  // The generated schema has no relation from entries to their lines, so the joined row is typed below.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase as any).from("accounting_journal_entries")
    .select("*, accounting_journal_lines(debit)", { count: "exact" })
    .eq("company_id", companyId);
  if (Array.isArray(filters.status)) query = query.in("status", filters.status);
  else if (filters.status !== "all") query = query.eq("status", filters.status);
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
    .order("created_at", { ascending: false })
    .range(start, start + filters.pageSize - 1);
  throwOnError(error);
  const rows = ((data ?? []) as (AccountingJournalEntry & { accounting_journal_lines?: { debit: number }[] })[])
    .map(({ accounting_journal_lines: lines, ...entry }): JournalRow => ({ ...entry, amount: (lines ?? []).reduce((sum, line) => sum.plus(line.debit || 0), new Decimal(0)).toNumber() }));
  return { rows, count: (count ?? 0) as number };
}

export async function getJournalCounts(companyId: string) {
  const count = async (statuses: readonly AccountingJournalStatus[]) => {
    const { count: found, error } = await supabase.from("accounting_journal_entries").select("id", { count: "exact", head: true })
      .eq("company_id", companyId).in("status", [...statuses]);
    throwOnError(error);
    return found ?? 0;
  };
  const [approve, drafts, inAccounts] = await Promise.all([count(JOURNAL_GROUPS.approve), count(JOURNAL_GROUPS.drafts), count(JOURNAL_GROUPS.in)]);
  return { approve, drafts, in: inAccounts, all: approve + drafts + inAccounts };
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

export async function createFiscalYear(companyId: string, input: { p_name: string; p_starts_on: string; p_ends_on: string }): Promise<string> {
  const { data, error } = await supabase.rpc("accounting_create_fiscal_year", { p_company_id: companyId, ...input });
  throwOnError(error);
  return data as string;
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
  if (!/^\d+(?:\.\d*)?$/.test(normalized)) return { minor: null, error: "Enter a valid amount." };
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
  if (!draft.journal_date) errors.push("Choose a date.");
  if (!draft.description.trim()) errors.push("Say what this entry is for.");
  const period = periods.find((item) => item.id === draft.period_id && item.company_id === companyId);
  if (!period) errors.push("That date is not in your accounts yet.");
  else if (period.status !== "open") errors.push("That month is closed.");
  else if (draft.journal_date < period.starts_on || draft.journal_date > period.ends_on) errors.push("The date must be inside an open month.");
  const lineTotals = calculateJournalLines(draft.lines, decimalPlaces);
  if (draft.lines.length < 2) errors.push("An entry needs at least two lines.");
  if (draft.lines.length > 500) errors.push("An entry can have up to 500 lines.");
  if (!lineTotals.balanced) errors.push("Both sides must add up to the same amount.");
  draft.lines.forEach((line, index) => {
    if (lineTotals.errors[index]) errors.push(`Line ${index + 1}: ${lineTotals.errors[index]}`);
    if (!line.account_id) return;
    const account = accounts.find((item) => item.id === line.account_id);
    if (!account || account.company_id !== companyId || !account.is_active || !account.allow_manual_posting || account.is_control_account) {
      errors.push(`Line ${index + 1}: choose an account that is switched on.`);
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

export async function createJournal(companyId: string, draft: JournalDraft): Promise<string> {
  const { data, error } = await supabase.rpc("accounting_create_journal", {
    p_company_id: companyId,
    p_journal_date: draft.journal_date,
    p_period_id: draft.period_id,
    p_description: draft.description.trim(),
    p_lines: journalLinesPayload(draft.lines, draft.decimal_places),
    ...(draft.reference.trim() ? { p_reference: draft.reference.trim() } : {}),
    ...(draft.currency ? { p_currency: draft.currency } : {}),
  });
  throwOnError(error);
  return data as string;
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

/** Adds a whole year with its months. Safe to run again: it only adds what is missing. */
export async function addYear(companyId: string, plan: YearPlan): Promise<void> {
  const yearId = plan.year?.id ?? await createFiscalYear(companyId, { p_name: plan.name, p_starts_on: plan.range.from, p_ends_on: plan.range.to });
  for (const month of plan.months) {
    await createAccountingPeriod(companyId, { p_fiscal_year_id: yearId, p_name: month.name, p_starts_on: month.from, p_ends_on: month.to });
  }
}

/** Takes an entry from where it stands to where it can go: into the accounts, or to a second person for approval. */
export async function finishJournal(companyId: string, journalId: string, status: AccountingJournalStatus, secondPerson: boolean): Promise<"waiting" | "in"> {
  let at = status;
  if (at === "draft" || at === "rejected") {
    await submitJournal(companyId, journalId);
    at = "submitted";
    if (secondPerson) return "waiting";
  }
  if (at === "submitted") {
    await approveJournal(companyId, journalId);
    at = "approved";
    // Whoever approves may not also add it when a second person is asked for.
    if (secondPerson) return "waiting";
  }
  if (at === "approved") await postJournal(companyId, journalId);
  return "in";
}

export async function reverseJournal(companyId: string, journalId: string, input: { p_reversal_date: string; p_period_id: string; p_reason: string }): Promise<void> {
  const { error } = await supabase.rpc("accounting_reverse_journal", {
    p_company_id: companyId,
    p_journal_id: journalId,
    ...input,
  });
  throwOnError(error);
}
