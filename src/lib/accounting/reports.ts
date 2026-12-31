import { supabase } from "@/integrations/supabase/client";
import type {
  AccountingBalanceSheetRow,
  AccountingGeneralLedgerRow,
  AccountingInventoryOnHandRow,
  AccountingPayablesAgingRow,
  AccountingProfitAndLossRow,
  AccountingReceivablesAgingRow,
  AccountingTrialBalanceRow,
} from "@/integrations/supabase/appSchema";

/** Plain names first; the order people read them in. */
export const ACCOUNTING_REPORTS = [
  { id: "profit-loss", label: "Profit and loss", view: "accounting_profit_and_loss" },
  { id: "balance-sheet", label: "Balance sheet", view: "accounting_balance_sheet" },
  { id: "receivables", label: "Who owes you", view: "accounting_receivables_aging" },
  { id: "payables", label: "Who you owe", view: "accounting_payables_aging" },
  { id: "inventory", label: "Stock", view: "accounting_inventory_on_hand" },
  { id: "general-ledger", label: "General ledger", view: "accounting_general_ledger" },
  { id: "trial-balance", label: "Trial balance", view: "accounting_trial_balance" },
] as const;

export const LATENESS: Record<string, string> = { current: "Not due yet", "1-30": "1 to 30 days late", "31-60": "31 to 60 days late", "61-90": "61 to 90 days late", "90+": "Over 90 days late" };

export type AccountingReportId = typeof ACCOUNTING_REPORTS[number]["id"];
export type AccountingReportView = typeof ACCOUNTING_REPORTS[number]["view"];

export type AccountingReportRows = {
  accounting_trial_balance: AccountingTrialBalanceRow;
  accounting_profit_and_loss: AccountingProfitAndLossRow;
  accounting_balance_sheet: AccountingBalanceSheetRow;
  accounting_general_ledger: AccountingGeneralLedgerRow;
  accounting_receivables_aging: AccountingReceivablesAgingRow;
  accounting_payables_aging: AccountingPayablesAgingRow;
  accounting_inventory_on_hand: AccountingInventoryOnHandRow;
};

const ORDER: Record<AccountingReportView, string[]> = {
  accounting_trial_balance: ["account_code"],
  accounting_profit_and_loss: ["account_code"],
  accounting_balance_sheet: ["account_code"],
  accounting_general_ledger: ["account_code", "journal_date", "journal_number", "line_number"],
  accounting_receivables_aging: ["due_date"],
  accounting_payables_aging: ["due_date"],
  accounting_inventory_on_hand: ["product_name"],
};

export const GENERAL_LEDGER_LIMIT = 1000;

export function isAccountingReportId(value: string | null): value is AccountingReportId {
  return ACCOUNTING_REPORTS.some((report) => report.id === value);
}

/** Converts a numeric view value without inventing one: invalid/missing values become null. */
export function toAmount(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function fetchAccountingReport<V extends AccountingReportView>(
  view: V,
  companyId: string,
): Promise<AccountingReportRows[V][]> {
  if (!companyId) throw new Error("An active company is required.");
  // RLS is authoritative; the explicit company filter keeps results scoped to the active company.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query: any = supabase.from(view).select("*").eq("company_id" as never, companyId as never);
  for (const column of ORDER[view]) query = query.order(column, { ascending: true });
  if (view === "accounting_general_ledger") query = query.limit(GENERAL_LEDGER_LIMIT);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as AccountingReportRows[V][]).filter((row) => row.company_id === companyId);
}

/** A trial balance has posted activity only when some account carries non-zero debits or credits. */
export function hasPostedActivity(rows: AccountingTrialBalanceRow[]): boolean {
  return rows.some((row) => (toAmount(row.total_debits) ?? 0) !== 0 || (toAmount(row.total_credits) ?? 0) !== 0);
}

export function sumBy<T>(rows: T[], pick: (row: T) => number | string | null | undefined): number {
  return rows.reduce((sum, row) => sum + (toAmount(pick(row)) ?? 0), 0);
}

/** Groups open document balances by currency so different currencies are never added together. */
export function balancesByCurrency<T extends { currency: string; balance_due: number | string }>(rows: T[]) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const amount = toAmount(row.balance_due);
    if (amount === null || amount === 0) continue;
    const code = (row.currency || "").toUpperCase();
    totals.set(code, (totals.get(code) ?? 0) + amount);
  }
  return [...totals.entries()].map(([currency, total]) => ({ currency, total }));
}

export function sumByAccountType<T extends { account_type: string }>(rows: T[], type: string, pick: (row: T) => number | string) {
  return sumBy(rows.filter((row) => row.account_type?.toLowerCase() === type), pick);
}
