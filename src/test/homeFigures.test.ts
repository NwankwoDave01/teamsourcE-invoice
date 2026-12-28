import { describe, expect, it } from "vitest";
import { customersMissingDetails, monthlyMoney, nrsMonth, weeklyInvoices, type HomeInvoice } from "@/lib/homeFigures";

const today = new Date(2026, 11, 28); // a Monday
let next = 0;
const invoice = (over: Partial<HomeInvoice>): HomeInvoice => ({
  id: String(next++), number: "INV", customer_name: "Acme", status: "Signed", invoice_type: "381", currency: "NGN",
  issue_date: "2026-12-10", due_date: "2027-01-10", total: 1000, amount_paid: 0, nrs_payment_status: "PENDING",
  submission_status: "signed", nrs_signed_at: "2026-12-10T09:00:00Z", irn: "INV001-A1B2C3D4-20261210", ...over,
});

describe("Home figures", () => {
  it("adds up six months, ending with this one, in naira only", () => {
    const months = monthlyMoney([
      invoice({ total: 1000, amount_paid: 400 }),
      invoice({ total: 300, nrs_payment_status: "PAID" }),
      invoice({ currency: "USD", total: 9999 }),
      invoice({ issue_date: "2026-07-01", total: 50 }),
      invoice({ issue_date: "2026-06-30", total: 70 }),
      invoice({ status: "Draft", total: 80 }),
    ], today);
    expect(months.map((month) => month.label)).toHaveLength(6);
    expect(months[5]).toMatchObject({ label: "Dec", invoiced: 1300, paid: 700 });
    expect(months[0]).toMatchObject({ label: "Jul", invoiced: 50, paid: 0 });
  });

  it("puts each invoice in the week it was issued", () => {
    const weeks = weeklyInvoices([
      invoice({ issue_date: "2026-12-28" }), invoice({ issue_date: "2026-12-27" }), invoice({ issue_date: "2026-12-21" }),
      invoice({ issue_date: "2026-07-06" }), invoice({ issue_date: "2026-07-05" }),
    ], today);
    expect(weeks).toHaveLength(26);
    expect([weeks[25].count, weeks[24].count, weeks[0].count]).toEqual([1, 2, 1]);
    expect(weeks.reduce((sum, week) => sum + week.count, 0)).toBe(4);
  });

  it("calls an invoice signed only when NRS really signed it, and counts each once", () => {
    const open = { nrs_signed_at: null };
    expect(nrsMonth([
      invoice({}),
      invoice({ ...open }),
      invoice({ ...open, status: "Ready", submission_status: "not_submitted", irn: null }),
      invoice({ ...open, status: "Ready", submission_status: "timeout" }),
      invoice({ ...open, status: "Validated", submission_status: "timeout" }),
      invoice({ ...open, status: "Validated", submission_status: "not_submitted", irn: "NRS-16W9M" }),
      invoice({ ...open, status: "Submitted", submission_status: "not_submitted", irn: "NRS-16WH8" }),
      invoice({ ...open, status: "Rejected" }),
      invoice({ ...open, status: "Draft" }),
      invoice({ issue_date: "2026-11-30" }),
    ], today)).toEqual({ signed: 1, fixing: 1, checking: 2, ready: 1, total: 5 });
  });

  it("finds active business customers with a detail NRS needs left blank", () => {
    const full = { buyer_type: "business", status: "Active", tin: "1", email: "a@b.ng", address_line1: "1 Road", city: "Ikeja", state: "Lagos" };
    expect(customersMissingDetails([full, { ...full, city: " " }, { ...full, state: null, status: "Inactive" }, { ...full, tin: null, buyer_type: "individual" }])).toHaveLength(1);
  });
});
