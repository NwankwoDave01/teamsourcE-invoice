import { supabase } from "@/integrations/supabase/client";
import type { AccountingChartAccount } from "@/integrations/supabase/appSchema";
import { createChartAccount, listChartAccounts } from "@/lib/accounting/chartOfAccounts";

export type ActiveBankAccount = {
  id: string;
  account_name: string;
  institution_name: string | null;
  account_number_masked: string | null;
  currency: string;
  gl_account_id: string;
};

function throwOnError(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

// The generated schema predates the deployed accounting tables and RPCs. Keep
// this narrow adapter frontend-owned instead of editing generated database types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const accountingClient = supabase as any;

export async function getActiveBankAccounts(companyId: string): Promise<ActiveBankAccount[]> {
  const { data, error } = await accountingClient.from("accounting_bank_accounts")
    .select("id, account_name, institution_name, account_number_masked, currency, gl_account_id")
    .eq("company_id", companyId).eq("is_active", true).order("account_name");
  throwOnError(error);
  return (data ?? []) as ActiveBankAccount[];
}

export async function createBankAccount(input: {
  companyId: string;
  accountName: string;
  glAccountId: string;
  currency: string;
  institutionName: string | null;
  accountNumberMasked: string | null;
  openingBalance?: number;
  openingDate?: string;
}) {
  const { data, error } = await accountingClient.rpc("accounting_create_bank_account", {
    p_company_id: input.companyId,
    p_account_name: input.accountName,
    p_gl_account_id: input.glAccountId,
    p_currency: input.currency,
    p_institution_name: input.institutionName,
    p_account_number_masked: input.accountNumberMasked,
    ...(input.openingBalance ? { p_opening_balance: input.openingBalance, p_opening_balance_date: input.openingDate } : {}),
  });
  throwOnError(error);
  return data as string;
}

/** The account that receives customer payments when a payment is added to the accounts. */
export async function setPaymentsAccount(companyId: string, bankAccountId: string) {
  const { error } = await accountingClient.rpc("accounting_set_payments_account", { p_company_id: companyId, p_bank_account_id: bankAccountId });
  throwOnError(error);
}

/** The accounts that hold VAT collected and VAT that can be claimed back. */
export async function getVatAccounts(companyId: string): Promise<{ collected: string | null; claimable: string | null }> {
  const { data, error } = await accountingClient.from("accounting_control_accounts").select("output_vat_id, input_vat_id").eq("company_id", companyId).maybeSingle();
  throwOnError(error);
  return { collected: data?.output_vat_id ?? null, claimable: data?.input_vat_id ?? null };
}

/** The next free code after 1000, so bank and cash accounts sit together at the top of the list. */
export function nextBankCode(accounts: readonly Pick<AccountingChartAccount, "account_code">[]) {
  const used = new Set(accounts.map((account) => account.account_code));
  const tens = Array.from({ length: 9 }, (_, index) => 1010 + index * 10);
  const rest = Array.from({ length: 99 }, (_, index) => 1001 + index);
  const free = [...tens, ...rest].find((code) => !used.has(String(code)));
  return String(free ?? `1000-${accounts.length + 1}`);
}

export class BankNameTaken extends Error {}

/**
 * Adds a bank or cash account with a place of its own in the accounts, so money can be recorded in and out of it.
 * The two steps are separate, so a second try picks up the place left by a first try that stopped half-way.
 */
export async function addBankAccount(companyId: string, input: { name: string; bank: string; lastFour: string; currency: string; inIt: number; since: string }) {
  const [banks, accounts] = await Promise.all([getActiveBankAccounts(companyId), listChartAccounts(companyId)]);
  const same = (name: string) => name.trim().toLowerCase() === input.name.trim().toLowerCase();
  if (banks.some((bank) => same(bank.account_name))) throw new BankNameTaken("You already have an account with this name.");
  const linked = new Set(banks.map((bank) => bank.gl_account_id));
  const ready = accounts.find((account) => same(account.account_name) && account.account_type === "asset" && account.is_active
    && account.allow_manual_posting && !account.is_control_account && !linked.has(account.id));
  const place = ready?.id ?? await createChartAccount(companyId, {
    account_code: nextBankCode(accounts), account_name: input.name, account_type: "asset", normal_balance: "debit", account_subtype: "",
    parent_account_id: "", is_control_account: false, allow_manual_posting: true, description: "",
  });
  return createBankAccount({
    companyId, accountName: input.name.trim(), glAccountId: place, currency: input.currency, institutionName: input.bank.trim() || null,
    accountNumberMasked: input.lastFour.trim() ? `•••• ${input.lastFour.trim()}` : null, openingBalance: input.inIt, openingDate: input.since,
  });
}
