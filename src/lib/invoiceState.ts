import { isOverdueInvoice } from "@/lib/invoiceFilters";
import { calendarDay, daysLate, stillToPay, type HomeInvoice } from "@/lib/homeFigures";
import { hasNrsIrn, isResultUnknown, isSignedByNrs } from "@/lib/nrs/invoiceRecord";
import { needsOriginalInvoice } from "../../supabase/functions/_shared/nrsInvoiceType";

export type StateInvoice = HomeInvoice & { payment_status?: string | null };
export type Tone = "good" | "info" | "warn" | "bad" | "quiet";

/**
 * Paid counts whether it was marked on the invoice or recorded in accounting.
 * Null means nothing is owed on it yet: a draft, a refused invoice or a note.
 */
export function invoicePayment(invoice: StateInvoice, today: Date): { label: string; tone: Tone; hint?: string } | null {
  const total = Number(invoice.total);
  const recorded = Number(invoice.amount_paid ?? 0);
  if (invoice.nrs_payment_status === "PAID" || invoice.payment_status === "Paid" || (total > 0 && recorded >= total)) return { label: "Paid", tone: "good" };
  const part = recorded > 0 || invoice.payment_status === "Partially Paid" || invoice.nrs_payment_status === "PARTIAL";
  const issued = (invoice.status === "Signed" || invoice.status === "Confirmed") && !needsOriginalInvoice(invoice.invoice_type);
  if (!issued) return part ? { label: "Part paid", tone: "info" } : null;
  if (isOverdueInvoice(invoice, today)) {
    const late = daysLate(invoice, today);
    return { label: part ? "Part paid, overdue" : "Overdue", tone: "bad", hint: `${late} ${late === 1 ? "day" : "days"} late` };
  }
  const left = -daysLate(invoice, today);
  const hint = left === 0 ? "Due today" : left === 1 ? "Due tomorrow" : left <= 30 ? `Due in ${left} days`
    : `Due ${calendarDay(invoice.due_date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  return { label: part ? "Part paid" : "Not paid", tone: part ? "info" : "warn", hint };
}

/** Where the invoice stands, in the groups used by the tabs. `status` is what the web address carries. */
export const INVOICE_GROUPS = [
  { key: "draft", label: "Drafts", status: "Draft", statuses: ["Draft", "In Review"] },
  { key: "send", label: "To send", status: "Ready", statuses: ["Approved", "Ready"] },
  { key: "check", label: "To check", status: "Submitted", statuses: ["Submitted", "Validated"] },
  { key: "signed", label: "Signed", status: "Signed", statuses: ["Signed", "Confirmed"] },
  { key: "refused", label: "Refused", status: "Rejected", statuses: ["Rejected"] },
  { key: "unlinked", label: "No NRS record", status: "none", statuses: ["none"] },
] as const;
export type InvoiceGroup = typeof INVOICE_GROUPS[number]["key"];

/** One plain status. It never says NRS signed an invoice without a signing date and a real NRS reference. */
export function invoiceStage(invoice: StateInvoice): { group: InvoiceGroup; label: string; tone: Tone } {
  const sending = invoice.submission_status;
  if (isResultUnknown(invoice)) return { group: "check", label: "No clear answer", tone: "warn" };
  switch (invoice.status) {
    case "Draft": return { group: "draft", label: "Draft", tone: "quiet" };
    case "In Review": return { group: "draft", label: "Waiting for approval", tone: "warn" };
    case "Approved":
    case "Ready":
      if (sending === "failed") return { group: "send", label: "Sending failed", tone: "bad" };
      if (sending === "timeout" || sending === "pending") return { group: "check", label: "No clear answer", tone: "warn" };
      return { group: "send", label: invoice.status === "Ready" ? "Ready to send" : "Approved", tone: "info" };
    case "Rejected":
      return { group: "refused", label: sending === "rejected" || hasNrsIrn(invoice) ? "Refused by NRS" : "Rejected", tone: "bad" };
    case "Signed":
    case "Confirmed":
      if (isSignedByNrs(invoice)) return { group: "signed", label: "Signed", tone: "good" };
      break;
    default:
      if (hasNrsIrn(invoice)) return { group: "check", label: "No clear answer", tone: "warn" };
  }
  return { group: "unlinked", label: "No NRS record", tone: "quiet" };
}

export const PAYMENT_GROUPS = [
  { key: "overdue", label: "Overdue" },
  { key: "later", label: "Not due yet" },
  { key: "paid", label: "Paid" },
] as const;
export type PaymentGroup = typeof PAYMENT_GROUPS[number]["key"];

/** Which payment total an issued sales invoice belongs to, or null when it is not in any. */
export function paymentGroup(invoice: StateInvoice, today: Date): PaymentGroup | null {
  if ((invoice.status !== "Signed" && invoice.status !== "Confirmed") || needsOriginalInvoice(invoice.invoice_type)) return null;
  if (invoicePayment(invoice, today)?.label === "Paid") return "paid";
  return isOverdueInvoice(invoice, today) ? "overdue" : "later";
}

/** Amounts are Naira only: different currencies are never added together. */
export function paymentTotals(invoices: readonly StateInvoice[], today: Date) {
  return PAYMENT_GROUPS.map(({ key, label }) => {
    const rows = invoices.filter((invoice) => paymentGroup(invoice, today) === key);
    const amount = rows.filter((invoice) => (invoice.currency || "NGN").toUpperCase() === "NGN")
      .reduce((sum, invoice) => sum + (key === "paid" ? Number(invoice.total) : stillToPay(invoice)), 0);
    return { key, label, count: rows.length, amount };
  });
}
