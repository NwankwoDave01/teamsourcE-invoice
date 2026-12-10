import { describe, expect, it } from "vitest";
import { sumPaymentAllocations } from "@/lib/accounting/payments";

describe("customer payment allocations", () => {
  it("adds every allocation amount for a payment", () => {
    expect(sumPaymentAllocations([
      { payment_id: "payment-1", amount: "25.25" },
      { payment_id: "payment-1", amount: "10" },
      { payment_id: "payment-2", amount: "7.50" },
    ])).toEqual(new Map([
      ["payment-1", "35.25"],
      ["payment-2", "7.5"],
    ]));
  });

  it("preserves large values and fractions when a payment has multiple allocations", () => {
    expect(sumPaymentAllocations([
      { payment_id: "payment-large", amount: "90071992547409.9998" },
      { payment_id: "payment-large", amount: "0.0001" },
    ])).toEqual(new Map([["payment-large", "90071992547409.9999"]]));
  });
});
