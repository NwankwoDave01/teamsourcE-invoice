import { supabase } from "@/integrations/supabase/client";
import type {
  AccountingAccountType,
  AccountingChartAccount,
  AccountingNormalBalance,
} from "@/integrations/supabase/appSchema";

export const ACCOUNT_TYPES: readonly AccountingAccountType[] = [
  "asset",
  "liability",
  "equity",
  "revenue",
  "expense",
];

export const NORMAL_BALANCES: readonly AccountingNormalBalance[] = ["debit", "credit"];

export const ACCOUNT_TYPE_LABELS: Record<AccountingAccountType, string> = {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  revenue: "Revenue",
  expense: "Expense",
};

export type AccountDraft = {
  account_code: string;
  account_name: string;
  account_type: string;
  normal_balance: string;
  account_subtype: string;
  parent_account_id: string;
  is_control_account: boolean;
  allow_manual_posting: boolean;
  description: string;
  is_active: boolean;
};

export type CreateChartAccountInput = Omit<AccountDraft, "is_active">;
export type UpdateChartAccountInput = Omit<AccountDraft, "account_code" | "account_type" | "normal_balance">;
export type AccountDraftErrors = Partial<Record<keyof AccountDraft, string>>;

export function canManageAccounting(roles: readonly string[]): boolean {
  return roles.includes("company_admin") || roles.includes("finance_officer");
}

export function isAccountType(value: unknown): value is AccountingAccountType {
  return typeof value === "string" && ACCOUNT_TYPES.includes(value as AccountingAccountType);
}

export function isNormalBalance(value: unknown): value is AccountingNormalBalance {
  return typeof value === "string" && NORMAL_BALANCES.includes(value as AccountingNormalBalance);
}

export function getDescendantAccountIds(
  accounts: readonly AccountingChartAccount[],
  accountId: string,
): Set<string> {
  const descendants = new Set([accountId]);
  let foundDescendant = true;

  while (foundDescendant) {
    foundDescendant = false;
    for (const account of accounts) {
      if (account.parent_account_id && descendants.has(account.parent_account_id) && !descendants.has(account.id)) {
        descendants.add(account.id);
        foundDescendant = true;
      }
    }
  }

  return descendants;
}

export function validateAccountDraft(
  draft: AccountDraft,
  accounts: readonly AccountingChartAccount[],
  companyId: string,
  currentAccountId?: string,
): AccountDraftErrors {
  const errors: AccountDraftErrors = {};
  const code = draft.account_code.trim();
  const name = draft.account_name.trim();

  if (!code) errors.account_code = "Account code is required.";
  else if (accounts.some((account) => account.company_id === companyId
    && account.account_code.toLowerCase() === code.toLowerCase()
    && account.id !== currentAccountId)) {
    errors.account_code = "This account code is already in use.";
  }

  if (!name) errors.account_name = "Account name is required.";

  if (!isAccountType(draft.account_type)) errors.account_type = "Choose a valid account type.";
  if (!isNormalBalance(draft.normal_balance)) errors.normal_balance = "Choose a valid normal balance.";
  if (draft.parent_account_id) {
    const parent = accounts.find((account) => account.id === draft.parent_account_id);
    if (!parent || parent.company_id !== companyId) {
      errors.parent_account_id = "Choose a parent account in this company.";
    } else if (!parent.is_active) {
      errors.parent_account_id = "An inactive account cannot be used as a parent.";
    } else if (parent.account_type !== draft.account_type) {
      errors.parent_account_id = "Parent and child accounts must have the same account type.";
    } else if (currentAccountId && getDescendantAccountIds(accounts, currentAccountId).has(parent.id)) {
      errors.parent_account_id = "An account cannot be its own parent or descendant.";
    }
  }

  return errors;
}

function optionalText(value: string): string | null {
  return value.trim() || null;
}

export async function listChartAccounts(companyId: string): Promise<AccountingChartAccount[]> {
  const { data, error } = await supabase
    .from("accounting_chart_of_accounts")
    .select("*")
    .eq("company_id", companyId)
    .order("account_code");

  if (error) throw error;
  return data ?? [];
}

export function createChartAccountArgs(companyId: string, input: CreateChartAccountInput) {
  return {
    p_company_id: companyId,
    p_account_code: input.account_code.trim(),
    p_account_name: input.account_name.trim(),
    p_account_type: input.account_type,
    p_normal_balance: input.normal_balance,
    p_account_subtype: optionalText(input.account_subtype),
    p_parent_account_id: input.parent_account_id || null,
    p_is_control_account: input.is_control_account,
    p_allow_manual_posting: input.allow_manual_posting,
    p_description: optionalText(input.description),
  };
}

export async function createChartAccount(companyId: string, input: CreateChartAccountInput): Promise<string> {
  const { data, error } = await supabase.rpc("accounting_create_account", createChartAccountArgs(companyId, input));
  if (error) throw error;
  return data;
}

export function updateChartAccountArgs(companyId: string, accountId: string, input: UpdateChartAccountInput) {
  return {
    p_company_id: companyId,
    p_account_id: accountId,
    p_account_name: input.account_name.trim(),
    p_account_subtype: optionalText(input.account_subtype),
    p_parent_account_id: input.parent_account_id || null,
    p_is_control_account: input.is_control_account,
    p_allow_manual_posting: input.allow_manual_posting,
    p_description: optionalText(input.description),
    p_is_active: input.is_active,
  };
}

export async function updateChartAccount(
  companyId: string,
  accountId: string,
  input: UpdateChartAccountInput,
): Promise<void> {
  const { error } = await supabase.rpc(
    "accounting_update_account",
    updateChartAccountArgs(companyId, accountId, input),
  );
  if (error) throw error;
}
