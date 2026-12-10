/** Payment statuses supported for a newly created NRS invoice. */
export type NrsPaymentStatus = "PENDING" | "PAID" | "REJECTED";

/**
 * Map the selected NRS invoice status to the NRS field value without allowing
 * the internal title-cased labels to leak into the external payload.
 * Missing status preserves the established new-invoice behavior: PENDING.
 * PARTIAL is intentionally excluded from invoice creation because the NRS
 * payment-status update contract requires an amount for partial settlement.
 */
export function toNrsPaymentStatus(value: unknown): NrsPaymentStatus {
  if (value == null || value === "") return "PENDING";

  switch (String(value).trim().toLowerCase()) {
    case "pending":
      return "PENDING";
    case "paid":
      return "PAID";
    case "rejected":
      return "REJECTED";
    default:
      throw new Error("Unsupported NRS payment status");
  }
}
