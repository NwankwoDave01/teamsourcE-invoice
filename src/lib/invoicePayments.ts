import { supabase } from "@/integrations/supabase/client";
import type { InvoicePaymentRow } from "@/integrations/supabase/appSchema";

export const PAYMENT_METHODS: { value: InvoicePaymentRow["method"]; label: string }[] = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "cheque", label: "Cheque" },
  { value: "pos", label: "POS" },
  { value: "other", label: "Other" },
];

/** The rules that refuse a payment are written for the person recording it. Anything else is a fault. */
const OWN_WORDS = new Set(["42501", "22023", "23514", "P0002"]);
function fail(error: { message: string; code?: string } | null, otherwise: string) {
  if (error) throw new Error(error.code && OWN_WORDS.has(error.code) && !/permission denied/i.test(error.message) ? `${error.message}.` : otherwise);
}

export async function getInvoicePayments(companyId: string, invoiceId: string): Promise<InvoicePaymentRow[]> {
  const { data, error } = await supabase.from("invoice_payments").select("*")
    .eq("company_id", companyId).eq("invoice_id", invoiceId)
    .order("payment_date", { ascending: false }).order("created_at", { ascending: false });
  fail(error, "The payments could not be loaded.");
  return data ?? [];
}

export async function recordPayment(input: {
  companyId: string;
  invoiceId: string;
  /** Stays the same when the same payment is tried again, so it is never recorded twice. */
  requestId: string;
  amount: string;
  paymentDate: string;
  method: InvoicePaymentRow["method"];
  reference: string;
  notes: string;
}) {
  const { error } = await supabase.rpc("invoice_record_payment", {
    p_company_id: input.companyId,
    p_invoice_id: input.invoiceId,
    p_request_id: input.requestId,
    p_amount: Number(input.amount),
    p_payment_date: input.paymentDate,
    p_method: input.method,
    p_reference: input.reference.trim() || null,
    p_notes: input.notes.trim() || null,
  });
  fail(error, "We couldn't confirm that the payment was recorded. Press Record payment again. It won't be recorded twice.");
}

export async function reversePayment(input: { companyId: string; paymentId: string; reversalDate: string; reason: string }) {
  const { error } = await supabase.rpc("invoice_reverse_payment", {
    p_company_id: input.companyId,
    p_payment_id: input.paymentId,
    p_reversal_date: input.reversalDate,
    p_reason: input.reason.trim(),
  });
  fail(error, "The payment could not be reversed. Refresh the page and try again.");
}
