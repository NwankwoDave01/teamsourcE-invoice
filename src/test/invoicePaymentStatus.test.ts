import { describe, expect, it } from "vitest";
import {
  computeInvoicePaymentSummary,
  validatePaymentAllocation,
} from "@/lib/invoicePaymentStatus";

describe("Invoice payment status lifecycle", () => {
  it("returns Pending when no confirmed payment has been allocated", () => {
    expect(computeInvoicePaymentSummary(10000, 0)).toEqual({
      paymentStatus: "Pending",
      amountPaid: 0,
      outstandingBalance: 10000,
      overpaidAmount: 0,
    });
  });

  it("returns Partially Paid when confirmed allocations are less than total", () => {
    expect(computeInvoicePaymentSummary(10000, 4500)).toEqual({
      paymentStatus: "Partially Paid",
      amountPaid: 4500,
      outstandingBalance: 5500,
      overpaidAmount: 0,
    });
  });

  it("returns Paid when confirmed allocations settle the full balance", () => {
    expect(computeInvoicePaymentSummary(10000, 10000)).toEqual({
      paymentStatus: "Paid",
      amountPaid: 10000,
      outstandingBalance: 0,
      overpaidAmount: 0,
    });
  });

  it("tracks overpaidAmount explicitly when confirmed allocations exceed total", () => {
    expect(computeInvoicePaymentSummary(10000, 11500)).toEqual({
      paymentStatus: "Paid",
      amountPaid: 11500,
      outstandingBalance: 0,
      overpaidAmount: 1500,
    });
  });

  it("blocks allocations exceeding outstanding balance unless overpayment is explicitly allowed", () => {
    expect(
      validatePaymentAllocation({
        invoiceTotal: 10000,
        alreadyPaid: 4000,
        allocationAmount: 7000,
      })
    ).toEqual({
      valid: false,
      error: "Payment amount exceeds outstanding balance (6000.00). Enable overpayment to proceed.",
    });

    expect(
      validatePaymentAllocation({
        invoiceTotal: 10000,
        alreadyPaid: 4000,
        allocationAmount: 7000,
        allowOverpayment: true,
      })
    ).toEqual({ valid: true });
  });

  it("rejects zero or negative payment amounts", () => {
    expect(
      validatePaymentAllocation({
        invoiceTotal: 10000,
        alreadyPaid: 0,
        allocationAmount: 0,
      }).valid
    ).toBe(false);
  });
});
