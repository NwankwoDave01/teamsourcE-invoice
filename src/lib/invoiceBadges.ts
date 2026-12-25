import type { DBInvoiceStatus } from "@/hooks/useCompanyData";

// Submission states that add nothing to what the invoice status badge already says.
const REPEATS: Record<string, DBInvoiceStatus[]> = {
  not_submitted: ["Draft", "In Review"],
  validated: ["Validated"],
  signed: ["Signed"],
};

/**
 * True only when the submission badge would repeat the invoice status next to it.
 * Failures, timeouts, approved invoices still to submit, pending, unknown and mismatched states always return false.
 */
export function submissionRepeatsStatus(invoiceStatus: DBInvoiceStatus, submissionStatus: string | null | undefined): boolean {
  return Boolean(submissionStatus && REPEATS[submissionStatus]?.includes(invoiceStatus));
}
