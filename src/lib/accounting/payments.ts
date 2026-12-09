import { supabase } from "@/integrations/supabase/client";
import Decimal from "decimal.js";

export type CustomerPaymentStatus = "draft" | "confirmed" | "voided" | "refunded";
export type CustomerPaymentMethod = "cash" | "bank_transfer" | "card" | "cheque" | "pos" | "other";

export type InvoicePaymentHistoryRow = {
  id: string;
  payment_number: string;
  payment_date: string;
  amount: string;
  payment_method: CustomerPaymentMethod;
  reference: string | null;
  status: CustomerPaymentStatus;
  notes: string | null;
  allocated_amount: string;
};

export type ActiveBankAccount = {
  id: string;
  account_name: string;
  institution_name: string | null;
  account_number_masked: string | null;
  currency: string;
  gl_account_id: string;
};

export function sumPaymentAllocations(
  rows: readonly { payment_id: string; amount: string }[],
): Map<string, string> {
  const PreciseDecimal = Decimal.clone({ precision: 50 });
  const totals = new Map<string, Decimal>();
  for (const row of rows) {
    const amount = new PreciseDecimal(row.amount);
    totals.set(row.payment_id, (totals.get(row.payment_id) ?? new PreciseDecimal(0)).plus(amount));
  }
  return new Map([...totals].map(([paymentId, amount]) => [paymentId, amount.toFixed()]));
}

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

export async function getInvoicePaymentHistory(companyId: string, invoiceId: string): Promise<InvoicePaymentHistoryRow[]> {
  const { data: allocations, error: allocationError } = await accountingClient
    .from("accounting_customer_payment_allocations")
    .select("payment_id, amount_text:amount::text").eq("company_id", companyId).eq("invoice_id", invoiceId);
  throwOnError(allocationError);
  const allocationRows = (allocations ?? []).map((row: { payment_id: string; amount_text: string }) => ({ payment_id: row.payment_id, amount: row.amount_text }));
  if (allocationRows.length === 0) return [];

  const { data: payments, error: paymentsError } = await accountingClient
    .from("accounting_customer_payments")
    .select("id, payment_number, payment_date, amount_text:amount::text, payment_method, reference, status, notes")
    .eq("company_id", companyId).in("id", allocationRows.map((row) => row.payment_id))
    .order("payment_date", { ascending: false });
  throwOnError(paymentsError);
  const allocatedByPayment = sumPaymentAllocations(allocationRows);
  return ((payments ?? []) as { id: string; payment_number: string; payment_date: string; amount_text: string; payment_method: CustomerPaymentMethod; reference: string | null; status: CustomerPaymentStatus; notes: string | null }[])
    .map(({ amount_text, ...payment }) => ({ ...payment, amount: amount_text, allocated_amount: allocatedByPayment.get(payment.id) ?? "0" }));
}

export type RecordInvoicePaymentInput = {
  companyId: string;
  invoiceId: string;
  amount: string;
  paymentDate: string;
  paymentMethod: CustomerPaymentMethod;
  bankAccountId: string;
  reference: string | null;
  notes: string | null;
};

export async function recordInvoicePayment(input: RecordInvoicePaymentInput) {
  const { data, error } = await accountingClient.rpc("record_invoice_payment", {
    p_company_id: input.companyId,
    p_invoice_id: input.invoiceId,
    p_amount: input.amount,
    p_payment_date: input.paymentDate,
    p_payment_method: input.paymentMethod,
    p_bank_account_id: input.bankAccountId,
    p_reference: input.reference,
    p_notes: input.notes,
  });
  throwOnError(error);
  return data as {
    payment_id: string;
    payment_number: string;
    journal_id: string;
    invoice_id: string;
    amount_paid: number | string;
    payment_status: string;
    outstanding_balance: number | string;
  };
}

export async function reverseCustomerPayment(input: {
  companyId: string;
  paymentId: string;
  reversalDate: string;
  reason: string;
}) {
  const { data, error } = await accountingClient.rpc("reverse_customer_payment", {
    p_company_id: input.companyId,
    p_payment_id: input.paymentId,
    p_reversal_date: input.reversalDate,
    p_reason: input.reason,
  });
  throwOnError(error);
  return data as { payment_id: string; status: "refunded"; reversal_journal_id: string };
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

export async function getActiveAssetAccounts(companyId: string) {
  const { data, error } = await accountingClient.from("accounting_chart_of_accounts")
    .select("id, account_code, account_name").eq("company_id", companyId)
    .eq("is_active", true).eq("account_type", "asset").order("account_code");
  throwOnError(error);
  return (data ?? []) as { id: string; account_code: string; account_name: string }[];
}
