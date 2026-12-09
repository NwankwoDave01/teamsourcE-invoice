import Decimal from "decimal.js";

export type InvoicePaymentStatus = "Pending" | "Partially Paid" | "Paid";
export type ExactAmount = string | number;

const ExactDecimal = Decimal.clone({ precision: 50 });

export interface InvoicePaymentSummary {
  paymentStatus: InvoicePaymentStatus;
  amountPaid: string;
  outstandingBalance: string;
  overpaidAmount: string;
}

function asNonNegative(value: ExactAmount): Decimal {
  try {
    const amount = new ExactDecimal(value);
    return amount.isFinite() && amount.gt(0) ? amount : new ExactDecimal(0);
  } catch {
    return new ExactDecimal(0);
  }
}

export function computeInvoicePaymentSummary(
  totalAmount: ExactAmount,
  confirmedPaid: ExactAmount,
): InvoicePaymentSummary {
  const total = asNonNegative(totalAmount);
  const paid = asNonNegative(confirmedPaid);
  let paymentStatus: InvoicePaymentStatus = "Pending";
  if (paid.gt(0) && (total.isZero() || paid.gte(total))) {
    paymentStatus = "Paid";
  } else if (paid.gt(0)) {
    paymentStatus = "Partially Paid";
  }
  return {
    paymentStatus,
    amountPaid: paid.toFixed(),
    outstandingBalance: Decimal.max(0, total.minus(paid)).toFixed(),
    overpaidAmount: Decimal.max(0, paid.minus(total)).toFixed(),
  };
}

export function validatePaymentAllocation(params: {
  invoiceTotal: ExactAmount;
  alreadyPaid: ExactAmount;
  allocationAmount: ExactAmount;
  decimalPlaces?: number;
}): { valid: true } | { valid: false; error: string } {
  const { invoiceTotal, alreadyPaid, allocationAmount, decimalPlaces = 4 } = params;
  const amountText = String(allocationAmount).trim();
  if (!/^\d+(?:\.\d+)?$/.test(amountText)) {
    return { valid: false, error: "Enter a valid positive payment amount." };
  }
  const [whole, fraction = ""] = amountText.split(".");
  if (fraction.length > decimalPlaces || whole.length > 16) {
    return { valid: false, error: `Use no more than ${decimalPlaces} decimal places and 16 whole digits.` };
  }
  const allocation = new ExactDecimal(amountText);
  if (!allocation.isFinite() || allocation.lte(0)) {
    return { valid: false, error: "Payment amount must be greater than zero." };
  }
  const total = asNonNegative(invoiceTotal);
  const paid = asNonNegative(alreadyPaid);
  const outstanding = Decimal.max(0, total.minus(paid));
  if (allocation.gt(outstanding)) {
    return { valid: false, error: `Payment amount exceeds outstanding balance (${outstanding.toFixed()}).` };
  }
  return { valid: true };
}
