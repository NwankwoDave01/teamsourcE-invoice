import { supabase } from "@/integrations/supabase/client";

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
}) {
  const { data, error } = await accountingClient.rpc("accounting_create_bank_account", {
    p_company_id: input.companyId,
    p_account_name: input.accountName,
    p_gl_account_id: input.glAccountId,
    p_currency: input.currency,
    p_institution_name: input.institutionName,
    p_account_number_masked: input.accountNumberMasked,
  });
  throwOnError(error);
  return data as string;
}

/** The account that receives customer payments when a payment is added to the accounts. */
export async function setPaymentsAccount(companyId: string, bankAccountId: string) {
  const { error } = await accountingClient.rpc("accounting_set_payments_account", { p_company_id: companyId, p_bank_account_id: bankAccountId });
  throwOnError(error);
}

export async function getActiveAssetAccounts(companyId: string) {
  const { data, error } = await accountingClient.from("accounting_chart_of_accounts")
    .select("id, account_code, account_name").eq("company_id", companyId)
    .eq("is_active", true).eq("account_type", "asset").order("account_code");
  throwOnError(error);
  return (data ?? []) as { id: string; account_code: string; account_name: string }[];
}
