/** What the screens offer once an invoice has been to NRS. The database enforces the same rules. */
export interface ProtectedInvoice {
  status: string;
  irn?: string | null;
  submission_status?: string | null;
  submission_response?: unknown;
  nrs_signed_at?: string | null;
  csid?: string | null;
  nrs_reopen_count?: number | null;
}

const SENT_STATUSES = new Set(["Submitted", "Validated", "Signed", "Confirmed"]);

/** Invoices that were sent to NRS are records and must be kept. */
export function isSentToNrs(invoice: ProtectedInvoice): boolean {
  return SENT_STATUSES.has(invoice.status)
    || Boolean(invoice.irn || invoice.nrs_signed_at || invoice.csid);
}

export function canReopenRejected(invoice: ProtectedInvoice): boolean {
  return invoice.status === "Rejected"
    && !invoice.nrs_signed_at
    && !invoice.csid
    && !["signed", "timeout", "pending"].includes(invoice.submission_status ?? "");
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function words(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim().slice(0, 500)] : [];
  if (Array.isArray(value)) return value.flatMap(words);
  const item = record(value);
  if (!item) return [];
  const [message] = words(item.message);
  const [field] = words(item.field);
  return message ? [field ? `${field}: ${message}` : message] : [];
}

/** The reasons saved with the last rejection, most specific first. Empty when none were saved. */
export function rejectionReasons(invoice: ProtectedInvoice): string[] {
  const saved = record(invoice.submission_response);
  if (!saved) return [];
  const response = record(saved.response);
  const error = record(response?.error);
  const candidates = [
    saved.errors, error?.details, error?.errors, response?.errors, response?.details,
    error?.public_message, response?.error, response?.message, saved.message,
  ];
  for (const candidate of candidates) {
    const found = words(candidate);
    if (found.length) return found.slice(0, 20);
  }
  return [];
}

/** Show the last rejection while it still matters: rejected now, or reopened and not yet sent again. */
export function showsLastRejection(invoice: ProtectedInvoice): boolean {
  if (invoice.status === "Rejected") return true;
  return (invoice.nrs_reopen_count ?? 0) > 0
    && !isSentToNrs(invoice)
    && rejectionReasons(invoice).length > 0;
}
