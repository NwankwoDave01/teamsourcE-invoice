export const NRS_INVOICE_PAYMENT_STATUSES = ["PENDING", "PAID", "REJECTED"] as const;
export type NrsInvoicePaymentStatus = (typeof NRS_INVOICE_PAYMENT_STATUSES)[number];

export function nrsPaymentStatusLabel(status: NrsInvoicePaymentStatus): string {
  switch (status) {
    case "PENDING": return "Pending";
    case "PAID": return "Paid";
    case "REJECTED": return "Rejected";
  }
}
