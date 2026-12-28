/**
 * Decides whether an invoice may enter the NRS submission flow at all.
 *
 * It runs before local validation because failing validation marks an invoice
 * Rejected, which must never happen to one that NRS has already signed or may
 * have signed. nrs_claim_submission_attempt repeats these rules in the database.
 */
export interface NrsGateInvoice {
  status?: unknown;
  submission_status?: unknown;
  nrs_signed_at?: unknown;
  csid?: unknown;
}

export interface NrsGateRefusal {
  http: number;
  body: { error: string; code: string; outcome?: "unknown" };
}

export function nrsSubmissionGate(
  invoice: NrsGateInvoice,
  attemptStatuses: readonly string[],
): NrsGateRefusal | null {
  const status = String(invoice.status ?? "");
  const submission = String(invoice.submission_status ?? "");

  if (
    status === "Signed" || status === "Confirmed" || submission === "signed" ||
    invoice.nrs_signed_at || invoice.csid || attemptStatuses.includes("succeeded")
  ) {
    return {
      http: 409,
      body: { code: "ALREADY_SIGNED", error: "This invoice is already signed. Nothing was sent or changed." },
    };
  }
  if (submission === "timeout" || attemptStatuses.includes("unknown")) {
    return {
      http: 409,
      body: {
        code: "OUTCOME_UNKNOWN", outcome: "unknown",
        error: "NRS may already have signed this invoice. Its result must be checked before it is sent again.",
      },
    };
  }
  if (attemptStatuses.includes("processing")) {
    return {
      http: 409,
      body: { code: "IN_PROGRESS", outcome: "unknown", error: "This invoice is already being sent to NRS." },
    };
  }
  if (status !== "Ready") {
    return {
      http: 409,
      body: { code: "NOT_READY", error: "Only a Ready invoice can be sent to NRS. Nothing was sent or changed." },
    };
  }
  return null;
}
