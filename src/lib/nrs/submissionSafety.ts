export interface SubmissionRecord {
  id: string;
  company_id: string;
  status: string;
  irn: string | null;
  submission_status?: string | null;
  nrs_reopen_count?: number | null;
}

/** No existing attempt field proves retry safety. Any history requires review. */
export function submissionBlockReason(invoice: SubmissionRecord, companyId: string | null, history: ReadonlySet<string> | undefined, deviceBlocked = false): string | null {
  if (!companyId || invoice.company_id !== companyId) return "Active company does not match this invoice.";
  if (history === undefined) return "Submission history is unavailable or refreshing. Signing is blocked.";
  if (deviceBlocked || history.has(invoice.id)) return "A previous attempt is recorded. Do not send it again. Refresh the page to see its result.";
  if (invoice.irn || (invoice.submission_status != null && invoice.submission_status !== "not_submitted")) return "A submission state is already recorded. Do not resubmit; review its status.";
  if (invoice.status !== "Ready") return "Only approved, ready invoices can be signed in the NRS sandbox.";
  return null;
}

// Non-secret safety marker only; never stores responses, invoice content or credentials.
function markerKey(userId: string, companyId: string, invoiceId: string) {
  return `teamsource-nrs-attempt:${userId}:${companyId}:${invoiceId}`;
}

/**
 * `round` is the invoice's nrs_reopen_count. Reopening a rejected invoice is checked
 * by the server, which refuses while any earlier attempt may have been signed, so a
 * marker from an earlier round no longer blocks. Older markers ("blocked") are round 0.
 */
export function hasDeviceAttempt(userId: string | undefined, companyId: string | null, invoiceId: string, round = 0): boolean {
  if (!userId || !companyId) return true;
  try {
    const stored = localStorage.getItem(markerKey(userId, companyId, invoiceId));
    if (stored === null) return false;
    const storedRound = stored === "blocked" ? 0 : Number(stored);
    return !Number.isInteger(storedRound) || storedRound >= round;
  } catch { return true; }
}

export function markDeviceAttempt(userId: string, companyId: string, invoiceId: string, round = 0): void {
  // Write BEFORE sending: a reload/network failure must not re-enable signing.
  localStorage.setItem(markerKey(userId, companyId, invoiceId), String(round));
}

/** Only after the server has said, in a readable reply, that nothing was signed and a retry is safe. */
export function clearDeviceAttempt(userId: string, companyId: string, invoiceId: string): void {
  try { localStorage.removeItem(markerKey(userId, companyId, invoiceId)); }
  catch { /* the marker stays, which keeps signing blocked */ }
}
