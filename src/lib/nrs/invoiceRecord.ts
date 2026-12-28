import type { NrsInvoiceCheckRow, NrsPaymentUpdateRow } from "@/integrations/supabase/appSchema";

export type NrsPaymentState = NonNullable<NrsInvoiceCheckRow["nrs_payment_status"]>;

export interface NrsRecordInvoice {
  status: string;
  irn?: string | null;
  submission_status?: string | null;
  nrs_signed_at?: string | null;
  nrs_payment_status?: string | null;
  amount_paid?: number | string | null;
  total: number | string;
}

export const NRS_PAYMENT_LABELS: Record<NrsPaymentState, string> = {
  PENDING: "Not paid",
  PARTIAL: "Part paid",
  PAID: "Paid",
  REJECTED: "Rejected",
};

/** Old practice invoices carry made-up references such as NRS-16VBD. */
export const hasNrsIrn = (invoice: NrsRecordInvoice): boolean =>
  /^[A-Za-z0-9]+-[A-Za-z0-9]{8}-\d{8}$/.test(invoice.irn ?? "");

export const isSignedByNrs = (invoice: NrsRecordInvoice): boolean =>
  (invoice.status === "Signed" || invoice.status === "Confirmed") && Boolean(invoice.nrs_signed_at) && hasNrsIrn(invoice);

/** It was sent, and nobody knows yet whether NRS signed it. */
export const isResultUnknown = (invoice: NrsRecordInvoice): boolean =>
  ["timeout", "pending", "validated"].includes(invoice.submission_status ?? "") && ["Ready", "Validated"].includes(invoice.status) && !invoice.nrs_signed_at && hasNrsIrn(invoice);

/** What NRS was last known to hold: signed with the invoice, then changed by checks and updates. */
export function currentNrsPayment(invoice: NrsRecordInvoice, checks: NrsInvoiceCheckRow[], updates: NrsPaymentUpdateRow[]): NrsPaymentState {
  const known = [
    ...checks.filter((row) => row.outcome === "found" && row.nrs_payment_status)
      .map((row) => ({ at: row.checked_at, state: row.nrs_payment_status as NrsPaymentState })),
    ...updates.filter((row) => row.status === "confirmed").map((row) => ({ at: row.created_at, state: row.payment_status as NrsPaymentState })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return known[0]?.state ?? (invoice.nrs_payment_status as NrsPaymentState | null | undefined) ?? "PENDING";
}

export type NextPayment =
  | { kind: "send"; status: "PARTIAL" | "PAID"; amount: number | null }
  | { kind: "check_first" }
  | { kind: "up_to_date" }
  | { kind: "nrs_ahead" };

/** What the "Tell NRS" button would send. The server works it out again and decides. */
export function nextPaymentUpdate(invoice: NrsRecordInvoice, checks: NrsInvoiceCheckRow[], updates: NrsPaymentUpdateRow[]): NextPayment {
  const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
  const total = cents(invoice.total);
  const paid = cents(invoice.amount_paid);
  const full = total > 0 && paid >= total;
  const current = currentNrsPayment(invoice, checks, updates);
  if (current === "PAID") return { kind: full ? "up_to_date" : "nrs_ahead" };
  if (current === "REJECTED") return { kind: "up_to_date" };
  const open = updates.filter((row) => row.status === "unknown" || row.status === "processing");
  if (full) return open.some((row) => row.payment_status === "PAID" || row.status === "processing") ? { kind: "check_first" } : { kind: "send", status: "PAID", amount: null };
  if (open.length) return { kind: "check_first" };
  const told = updates.filter((row) => row.status === "confirmed" && row.payment_status === "PARTIAL").reduce((sum, row) => sum + cents(row.amount), 0);
  if (paid > told) return { kind: "send", status: "PARTIAL", amount: (paid - told) / 100 };
  return { kind: paid < told ? "nrs_ahead" : "up_to_date" };
}
