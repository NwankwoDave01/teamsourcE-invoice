import { supabase } from "@/integrations/supabase/client";
import type { AccountingInvoicePostingQueueRow, AccountingPaymentPostingQueueRow } from "@/integrations/supabase/appSchema";

export type WaitingReason = { reason: string; fix: string; link?: { to: string; label: string } };
export type WaitingItem = WaitingReason & {
  key: string;
  kind: "invoice" | "payment";
  /** The invoice or payment that waits. */
  id: string;
  invoiceId: string;
  title: string;
  customer: string;
  amount: number;
  currency: string;
  stuck: boolean;
  nextTry: string | null;
};

const SETUP = { to: "/app/accounting/setup", label: "Open accounting setup" };

/** Says in plain words why something is not in the accounts yet, and what to do about it. */
export function waitingReason(error: string | null): WaitingReason {
  if (!error) return { reason: "Next in line.", fix: "It goes in within a minute or two." };
  const stock = /^Insufficient stock for (.+?) \(SKU/.exec(error);
  // Entries tried before the split name the product by its ID only.
  const unnamed = !stock && /^Insufficient stock/.test(error);
  if (stock || unnamed || /inventory location/i.test(error)) {
    return { reason: stock ? `Not enough stock is recorded for ${stock[1]}.` : unnamed ? "Not enough stock is recorded for the goods on this invoice." : "There is no stock location for the goods on this invoice.",
      fix: "Stock can't be entered in TS360 yet, so this waits here. The invoice itself is not affected." };
  }
  const currency = /must match company base currency \((\w+)\)/.exec(error);
  if (currency) return { reason: `This invoice is not in ${currency[1]}, the currency of your accounts.`, fix: "Your accountant can add it as a journal entry instead.", link: { to: "/app/accounting/journals", label: "Open journal entries" } };
  if (/open (accounting )?period/i.test(error)) return { reason: "No open accounting period covers its date.", fix: "Add or reopen the period, then press Try again.", link: SETUP };
  if (/account that receives customer payments/i.test(error)) return { reason: "We don't know which bank or cash account the money went into.", fix: "Choose the account for customer payments, then press Try again.", link: SETUP };
  if (/^Configure/i.test(error)) return { reason: "An account needed for this entry is missing.", fix: "Switch Accounting off and on again in Settings to prepare the standard accounts, then press Try again.", link: { to: "/app/settings?tab=accounting", label: "Open Settings" } };
  if (/totals are invalid/i.test(error)) return { reason: "The amounts on this invoice don't add up.", fix: "Your accountant can add the right figures as a journal entry.", link: { to: "/app/accounting/journals", label: "Open journal entries" } };
  return { reason: "Something went wrong while adding this.", fix: "Press Try again. If it stays here, contact support." };
}

type InvoiceBits = { id: string; number: string; customer_name: string; total: number; currency: string | null };
type InvoiceJoin = Pick<AccountingInvoicePostingQueueRow, "status" | "last_error" | "next_attempt_at"> & { invoices: InvoiceBits };
type PaymentJoin = Pick<AccountingPaymentPostingQueueRow, "status" | "step" | "last_error" | "next_attempt_at"> & {
  invoice_payments: { id: string; amount: number; payment_number: string; invoices: InvoiceBits };
};

const isStuck = (status: string) => status === "failed" || status === "dead_letter";

export function buildWaiting(invoices: InvoiceJoin[], payments: PaymentJoin[]): WaitingItem[] {
  const waitingInvoices = new Set(invoices.map((row) => row.invoices.id));
  const items: WaitingItem[] = [
    ...invoices.map((row): WaitingItem => ({
      ...waitingReason(isStuck(row.status) ? row.last_error ?? "unknown" : null),
      key: `invoice-${row.invoices.id}`, kind: "invoice", id: row.invoices.id, invoiceId: row.invoices.id,
      title: `Invoice ${row.invoices.number}`, customer: row.invoices.customer_name, amount: row.invoices.total, currency: row.invoices.currency ?? "NGN",
      stuck: isStuck(row.status), nextTry: isStuck(row.status) ? row.next_attempt_at : null,
    })),
    ...payments.map((row): WaitingItem => {
      const payment = row.invoice_payments;
      const behind = waitingInvoices.has(payment.invoices.id);
      const stuck = isStuck(row.status) && !behind;
      return {
        ...(behind ? { reason: "Its invoice is still waiting.", fix: "It goes in by itself after the invoice." } : waitingReason(stuck ? row.last_error ?? "unknown" : null)),
        key: `payment-${payment.id}`, kind: "payment", id: payment.id, invoiceId: payment.invoices.id,
        title: `${row.step === "reversal" ? "Reversed payment" : "Payment"} for ${payment.invoices.number}`, customer: payment.invoices.customer_name,
        amount: payment.amount, currency: payment.invoices.currency ?? "NGN",
        stuck, nextTry: stuck ? row.next_attempt_at : null,
      };
    }),
  ];
  return items.sort((a, b) => Number(b.stuck) - Number(a.stuck));
}

// The generated schema has no relations for these tables, so the joins are typed above.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const client = supabase as any;
const WAITING = ["queued", "processing", "failed", "dead_letter"];
const INVOICE = "invoices(id, number, customer_name, total, currency)";

export async function getWaiting(companyId: string): Promise<{ items: WaitingItem[]; leftOut: number }> {
  const [invoices, payments, skipped] = await Promise.all([
    client.from("accounting_invoice_posting_queue").select(`status, last_error, next_attempt_at, ${INVOICE}`)
      .eq("company_id", companyId).in("status", WAITING).order("queued_at"),
    client.from("accounting_payment_posting_queue").select(`status, step, last_error, next_attempt_at, invoice_payments(id, amount, payment_number, ${INVOICE})`)
      .eq("company_id", companyId).in("status", WAITING).order("queued_at"),
    client.from("accounting_invoice_posting_queue").select("invoice_id", { count: "exact", head: true })
      .eq("company_id", companyId).eq("status", "skipped"),
  ]);
  if (invoices.error || payments.error || skipped.error) throw new Error("The list could not be loaded.");
  return { items: buildWaiting(invoices.data ?? [], payments.data ?? []), leftOut: skipped.count ?? 0 };
}

export async function retryWaiting(companyId: string, item: Pick<WaitingItem, "kind" | "id">) {
  if (item.kind === "payment") {
    const { error } = await supabase.rpc("accounting_retry_payment_posting", { p_company_id: companyId, p_payment_id: item.id });
    if (error) throw new Error("We couldn't try again. Refresh the page and press Try again.");
    return;
  }
  const { data, error } = await supabase.rpc("accounting_retry_invoice_posting", { p_company_id: companyId, p_invoice_id: item.id });
  if (error || (data as { ok?: boolean } | null)?.ok !== true) throw new Error("We couldn't try again. Refresh the page and press Try again.");
}

export async function bringInEarlier(companyId: string): Promise<number> {
  const { data, error } = await supabase.rpc("accounting_enqueue_historical_signed_invoices", { p_company_id: companyId });
  if (error) throw new Error("The earlier invoices could not be brought in. Try again.");
  return data as number;
}

export async function setAccountingEnabled(companyId: string, enabled: boolean) {
  const { error } = await supabase.rpc("accounting_set_enabled", { p_company_id: companyId, p_enabled: enabled });
  if (error) throw new Error(`Accounting could not be switched ${enabled ? "on" : "off"}. Try again.`);
}
