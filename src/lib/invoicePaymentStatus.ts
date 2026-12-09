export type InvoicePaymentStatus = "Pending" | "Partially Paid" | "Paid";

export interface InvoicePaymentSummary {
  paymentStatus: InvoicePaymentStatus;
  amountPaid: number;
  outstandingBalance: number;
  overpaidAmount: number;
}

export function computeInvoicePaymentSummary(
  totalAmount: number,
  confirmedPaid: number
): InvoicePaymentSummary {
  const total = Math.max(0, Number.isFinite(totalAmount) ? totalAmount : 0);
  const paid = Math.max(0, Number.isFinite(confirmedPaid) ? confirmedPaid : 0);

  let paymentStatus: InvoicePaymentStatus = "Pending";
  if (paid > 0 && (total === 0 || paid >= total)) {
    paymentStatus = "Paid";
  } else if (paid > 0 && paid < total) {
    paymentStatus = "Partially Paid";
  }

  return {
    paymentStatus,
    amountPaid: paid,
    outstandingBalance: Math.max(0, total - paid),
    overpaidAmount: Math.max(0, paid - total),
  };
}

export function validatePaymentAllocation(params: {
  invoiceTotal: number;
  alreadyPaid: number;
  allocationAmount: number;
  allowOverpayment?: boolean;
}): { valid: true } | { valid: false; error: string } {
  const { invoiceTotal, alreadyPaid, allocationAmount, allowOverpayment = false } = params;

  if (!Number.isFinite(allocationAmount) || allocationAmount <= 0) {
    return { valid: false, error: "Payment amount must be greater than zero." };
  }

  const outstanding = Math.max(0, invoiceTotal - alreadyPaid);
  if (!allowOverpayment && allocationAmount > outstanding) {
    return {
      valid: false,
      error: `Payment amount exceeds outstanding balance (${outstanding.toFixed(2)}). Enable overpayment to proceed.`,
    };
  }

  return { valid: true };
}
