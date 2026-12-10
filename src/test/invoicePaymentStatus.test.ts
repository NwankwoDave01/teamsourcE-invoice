import { describe, expect, it } from "vitest";
import {
  computeInvoicePaymentSummary,
  validatePaymentAllocation,
} from "@/lib/invoicePaymentStatus";

describe("Invoice payment status lifecycle", () => {
  it("returns Pending when no confirmed payment has been allocated", () => {
    expect(computeInvoicePaymentSummary(10000, 0)).toEqual({
      paymentStatus: "Pending",
      amountPaid: "0",
      outstandingBalance: "10000",
      overpaidAmount: "0",
    });
  });

  it("returns Partially Paid when confirmed allocations are less than total", () => {
    expect(computeInvoicePaymentSummary(10000, 4500)).toEqual({
      paymentStatus: "Partially Paid",
      amountPaid: "4500",
      outstandingBalance: "5500",
      overpaidAmount: "0",
    });
  });

  it("returns Paid when confirmed allocations settle the full balance", () => {
    expect(computeInvoicePaymentSummary(10000, 10000)).toEqual({
      paymentStatus: "Paid",
      amountPaid: "10000",
      outstandingBalance: "0",
      overpaidAmount: "0",
    });
  });

  it("tracks overpaidAmount explicitly when confirmed allocations exceed total", () => {
    expect(computeInvoicePaymentSummary(10000, 11500)).toEqual({
      paymentStatus: "Paid",
      amountPaid: "11500",
      outstandingBalance: "0",
      overpaidAmount: "1500",
    });
  });

  it("blocks allocations exceeding outstanding balance", () => {
    expect(
      validatePaymentAllocation({
        invoiceTotal: 10000,
        alreadyPaid: 4000,
        allocationAmount: 7000,
      })
    ).toEqual({
      valid: false,
      error: "Payment amount exceeds outstanding balance (6000).",
    });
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

  it("keeps NUMERIC-sized values exact beyond JavaScript safe integer precision", () => {
    expect(computeInvoicePaymentSummary("90071992547409.9999", "90071992547409.9998")).toEqual({
      paymentStatus: "Partially Paid",
      amountPaid: "90071992547409.9998",
      outstandingBalance: "0.0001",
      overpaidAmount: "0",
    });
    expect(validatePaymentAllocation({
      invoiceTotal: "90071992547409.9999",
      alreadyPaid: "90071992547409.9998",
      allocationAmount: "0.0001",
    })).toEqual({ valid: true });
  });

  it("rejects fractional overpayment at the fourth decimal boundary", () => {
    expect(validatePaymentAllocation({
      invoiceTotal: "100.0000",
      alreadyPaid: "99.9999",
      allocationAmount: "0.0002",
    })).toEqual({
      valid: false,
      error: "Payment amount exceeds outstanding balance (0.0001).",
    });
  });

  it("rejects amounts beyond the deployed NUMERIC(20,4) precision", () => {
    expect(validatePaymentAllocation({ invoiceTotal: "100", alreadyPaid: "0", allocationAmount: "1.00001" }).valid).toBe(false);
    expect(validatePaymentAllocation({ invoiceTotal: "10000000000000000", alreadyPaid: "0", allocationAmount: "10000000000000000" }).valid).toBe(false);
  });
});
