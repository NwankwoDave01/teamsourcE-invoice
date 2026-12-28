import { describe, expect, it } from "vitest";
import { invoicePayment, invoiceStage, paymentGroup, paymentTotals, type StateInvoice } from "@/lib/invoiceState";

const today = new Date(2026, 11, 28);
const signed: StateInvoice = {
  id: "1", number: "INV-1", customer_name: "Ada", status: "Signed", invoice_type: "381", currency: "NGN", issue_date: "2026-12-01", due_date: "2026-12-31",
  total: 1000, amount_paid: 0, nrs_payment_status: "PENDING", payment_status: "Pending", submission_status: "signed", nrs_signed_at: "2026-12-01T09:00:00Z", irn: "INV1-A1B2C3D4-20261201",
};
const pay = (change: Partial<StateInvoice>) => invoicePayment({ ...signed, ...change }, today);
const stage = (change: Partial<StateInvoice>) => invoiceStage({ ...signed, ...change }).label;

describe("invoice payment", () => {
  it("is paid when marked on the invoice or recorded in accounting", () => {
    expect(pay({ nrs_payment_status: "PAID" })?.label).toBe("Paid");
    expect(pay({ nrs_payment_status: "PAID", status: "Rejected" })?.label).toBe("Paid");
    expect(pay({ payment_status: "Paid", amount_paid: 1000 })?.label).toBe("Paid");
  });

  it("says how late or how soon an unpaid invoice is", () => {
    expect(pay({})).toEqual({ label: "Not paid", tone: "warn", hint: "Due in 3 days" });
    expect(pay({ due_date: "2026-12-28" })?.hint).toBe("Due today");
    expect(pay({ due_date: "2026-12-27" })).toEqual({ label: "Overdue", tone: "bad", hint: "1 day late" });
    expect(pay({ amount_paid: 400 })?.label).toBe("Part paid");
  });

  it("says nothing when no money is owed yet", () => {
    expect(pay({ status: "Draft" })).toBeNull();
    expect(pay({ invoice_type: "380" })).toBeNull();
  });

  it("adds up each payment group, in Naira only", () => {
    const rows = [signed, { ...signed, currency: "USD" }, { ...signed, amount_paid: 400, due_date: "2026-12-01" }, { ...signed, nrs_payment_status: "PAID" }, { ...signed, status: "Draft" as const }];
    expect(paymentTotals(rows, today).map(({ key, count, amount }) => [key, count, amount])).toEqual([["overdue", 1, 600], ["later", 2, 1000], ["paid", 1, 1000]]);
    expect(paymentGroup(rows[4], today)).toBeNull();
  });
});

describe("invoice stage", () => {
  it("says Signed only with proof from NRS", () => {
    expect(stage({})).toBe("Signed");
    expect(stage({ nrs_signed_at: null })).toBe("No NRS record");
    expect(stage({ irn: "NRS-16VBD" })).toBe("No NRS record");
  });

  it("keeps an unknown result apart from ready and refused invoices", () => {
    expect(stage({ status: "Ready", submission_status: "timeout", nrs_signed_at: null })).toBe("No clear answer");
    expect(stage({ status: "Validated", submission_status: "timeout", nrs_signed_at: null })).toBe("No clear answer");
    expect(stage({ status: "Ready", submission_status: "failed", nrs_signed_at: null })).toBe("Sending failed");
    expect(stage({ status: "Ready", submission_status: "not_submitted", irn: null, nrs_signed_at: null })).toBe("Ready to send");
    expect(stage({ status: "Rejected", submission_status: "rejected" })).toBe("Refused by NRS");
    expect(stage({ status: "Rejected", submission_status: "not_submitted", irn: null })).toBe("Rejected");
  });
});
