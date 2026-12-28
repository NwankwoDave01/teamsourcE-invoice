import { describe, expect, it } from "vitest";
import { invoiceSteps, moneyLine } from "@/lib/invoiceProgress";
import type { StateInvoice } from "@/lib/invoiceState";
import { documentText, paymentMeansText } from "@/lib/nrs/displayLabels";
import { invoiceMode } from "@/lib/nrs/invoiceMode";
import type { NrsInvoiceCheckRow } from "@/integrations/supabase/appSchema";

const today = new Date(2026, 11, 28);
const base = {
  id: "1", number: "INV-1", customer_name: "A", status: "Draft", invoice_type: "381", currency: "NGN", issue_date: "2026-12-28", due_date: "2027-01-27",
  total: 1000, amount_paid: 0, nrs_payment_status: "PENDING", submission_status: "not_submitted", nrs_signed_at: null, irn: null,
} as StateInvoice;
const signed = { ...base, status: "Signed", submission_status: "signed", nrs_signed_at: "2026-12-28T16:08:00Z", irn: "INV1-ABCDEFGH-20261228" } as StateInvoice;
const states = (invoice: StateInvoice, problems: number | null = 0) => invoiceSteps(invoice, problems, today).map((step) => `${step.label}: ${step.state}`);

describe("invoice progress", () => {
  it("moves past Ready once NRS has signed", () => {
    expect(states(base)).toEqual(["Draft: now", "Ready to send: todo", "Signed by NRS: todo", "Paid: todo"]);
    expect(states({ ...base, status: "Ready" })).toEqual(["Draft: done", "Ready to send: now", "Signed by NRS: todo", "Paid: todo"]);
    expect(states(signed)).toEqual(["Draft: done", "Ready to send: done", "Signed by NRS: done", "Paid: now"]);
    expect(states({ ...signed, amount_paid: 1000 }).at(-1)).toBe("Paid: done");
  });

  it("never says signed without a real NRS record", () => {
    expect(states({ ...signed, irn: "NRS-16VBD" })[2]).toBe("No NRS record: ask");
    expect(states({ ...signed, status: "Validated", submission_status: "timeout", nrs_signed_at: null })[2]).toBe("No clear answer: ask");
    expect(states({ ...base, status: "Rejected", submission_status: "rejected" })[2]).toBe("Refused by NRS: bad");
    expect(states({ ...base, status: "Rejected" }).slice(1, 3)).toEqual(["Rejected: bad", "Signed by NRS: todo"]);
    expect(states({ ...base, status: "Ready", submission_status: "failed" })[2]).toBe("Sending failed: bad");
  });

  it("claims the details are checked only when they were", () => {
    const hint = (problems: number | null) => invoiceSteps({ ...base, status: "Ready" }, problems, today)[1].hint;
    expect([hint(null), hint(2), hint(0)]).toEqual([undefined, "Details to correct", "All details checked"]);
  });

  it("shows part payments and leaves payment off credit notes", () => {
    const part = { ...signed, amount_paid: 400 };
    expect(invoiceSteps(part, null, today)[3]).toMatchObject({ share: 0.4, hint: "₦400.00 so far" });
    expect(moneyLine(part, today, "27 Jan 2027")).toBe("₦600.00 still owed · due in 30 days");
    expect(moneyLine(base, today, "27 Jan 2027")).toBe("Payment due 27 Jan 2027");
    expect(states({ ...signed, invoice_type: "380" })).toHaveLength(3);
    expect(moneyLine({ ...signed, invoice_type: "380" }, today, "x")).toBeNull();
  });
});

describe("test and live labels", () => {
  const check = (environment: string) => ({ environment } as NrsInvoiceCheckRow);
  it("follows the setting until the invoice is sent", () => {
    expect(invoiceMode(false, "sandbox", [], [])).toBe("sandbox");
    expect(invoiceMode(false, "production", [], [])).toBe("production");
    expect(invoiceMode(false, null, [], [])).toBeNull();
  });
  it("never calls an old test invoice live after the company moves to live", () => {
    expect(invoiceMode(true, "production", [check("sandbox")], [])).toBe("sandbox");
    expect(invoiceMode(true, "production", [check("production")], [])).toBe("production");
    expect(invoiceMode(true, "production", [], [])).toBeNull();
    expect(invoiceMode(true, "sandbox", [], [])).toBe("sandbox");
  });
});

it("uses everyday words instead of codes", () => {
  expect([documentText("381"), documentText("credit_note"), documentText("999")]).toEqual(["Sales invoice", "Credit note", "Invoice"]);
  expect([paymentMeansText("30"), paymentMeansText("ZZ"), paymentMeansText(null)]).toEqual(["Bank transfer", null, null]);
});
