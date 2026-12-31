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

/** The accounts every company starts with. Any other code was added by someone in the company. */
const STANDARD_CODES = new Set(["1000", "1100", "1200", "1300", "1500", "1590", "2000", "2100", "2200", "3000", "3100", "3200", "4000", "4100", "4200", "5000", "5100", "5200", "5300", "5400", "5500", "5900"]);

/** Who looks after an account: TS360 writes to it by itself, it came with the company, or someone added it. */
export const accountKeeper = (account: Pick<AccountingChartAccount, "account_code" | "is_control_account">): "ts360" | "standard" | "added" =>
  account.is_control_account ? "ts360" : STANDARD_CODES.has(account.account_code) ? "standard" : "added";

/** The side an account of this type normally grows on. */
export const usualBalance = (type: AccountingAccountType): AccountingNormalBalance => type === "asset" || type === "expense" ? "debit" : "credit";

const FIRST_CODE: Record<AccountingAccountType, number> = { asset: 1000, liability: 2000, equity: 3000, revenue: 4000, expense: 5000 };
/** A free code beside the other accounts of the same type. */
export function suggestAccountCode(accounts: readonly Pick<AccountingChartAccount, "account_code">[], type: AccountingAccountType): string {
  const used = new Set(accounts.map((account) => account.account_code));
  const first = FIRST_CODE[type];
  const inRange = accounts.map((account) => Number(account.account_code)).filter((code) => Number.isInteger(code) && code >= first && code < first + 1000);
  const last = inRange.length ? Math.max(...inRange) : first;
  const next = Math.floor(last / 10) * 10 + 10;
  for (let code = next; code < first + 1000; code += 10) if (!used.has(String(code))) return String(code);
  for (let code = first + 1; code < first + 1000; code += 1) if (!used.has(String(code))) return String(code);
  return "";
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
