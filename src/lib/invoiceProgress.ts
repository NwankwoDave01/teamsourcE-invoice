import { formatCurrency } from "@/lib/format";
import { stillToPay } from "@/lib/homeFigures";
import { invoicePayment, invoiceStage, type StateInvoice } from "@/lib/invoiceState";
import { needsOriginalInvoice } from "@/lib/nrs/invoiceTypeCode";

export interface InvoiceStep {
  label: string;
  hint?: string;
  state: "done" | "now" | "todo" | "bad" | "ask";
  /** How much of the bar is filled, for a step that is under way. */
  share?: number;
}

const day = (value: string) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
export const dayAndTime = (value: string) =>
  new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

/** Where the invoice is on its way from draft to paid. `problems` is null until the details have been checked. */
export function invoiceSteps(invoice: StateInvoice & { created_at?: string }, problems: number | null, today: Date): InvoiceStep[] {
  const { group, label } = invoiceStage(invoice);
  const failed = label === "Sending failed";
  const rejectedHere = label === "Rejected";
  const checked = "All details checked";

  const steps: InvoiceStep[] = [
    { label: "Draft", hint: invoice.created_at ? `Made ${day(invoice.created_at)}` : undefined, state: group === "draft" ? "now" : "done" },
    rejectedHere ? { label: "Rejected", hint: "Before it was sent", state: "bad" }
      : group === "draft" ? { label: "Ready to send", state: "todo" }
      : group === "send" && !failed ? { label: "Ready to send", hint: problems === null ? undefined : problems ? "Details to correct" : checked, state: "now" }
      : { label: "Ready to send", hint: group === "signed" ? checked : undefined, state: "done" },
    group === "signed" ? { label: "Signed by NRS", hint: dayAndTime(invoice.nrs_signed_at as string), state: "done" }
      : group === "refused" && !rejectedHere ? { label, state: "bad" }
      : failed ? { label, state: "bad" }
      : group === "check" || group === "unlinked" ? { label, state: "ask" }
      : { label: "Signed by NRS", state: "todo" },
  ];
  // Credit and debit notes are not paid on their own.
  if (needsOriginalInvoice(invoice.invoice_type)) return steps;

  const payment = invoicePayment(invoice, today);
  const paid = Number(invoice.amount_paid ?? 0);
  if (payment?.label === "Paid") steps.push({ label: "Paid", hint: "In full", state: "done" });
  else if (group === "signed" || group === "unlinked") {
    steps.push({
      label: "Paid", state: "now", share: paid / Math.max(Number(invoice.total), 1),
      hint: paid > 0 ? `${formatCurrency(paid, invoice.currency)} so far` : payment?.hint,
    });
  } else steps.push({ label: "Paid", state: "todo" });
  return steps;
}

/** One line about the money, shown under the total. */
export function moneyLine(invoice: StateInvoice, today: Date, dueText: string): string | null {
  if (needsOriginalInvoice(invoice.invoice_type)) return null;
  const payment = invoicePayment(invoice, today);
  if (payment?.label === "Paid") return "Paid in full";
  if (!payment?.hint) return `Payment due ${dueText}`;
  const owed = formatCurrency(stillToPay(invoice).toFixed(2), invoice.currency);
  return `${owed} still owed · ${payment.hint.charAt(0).toLowerCase()}${payment.hint.slice(1)}`;
}
