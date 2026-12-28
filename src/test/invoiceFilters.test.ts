import { describe, expect, it } from "vitest";
import {
  invoiceCustomerOptions,
  isOverdueInvoice,
  matchesInvoiceFilters,
  type InvoiceListFilters,
} from "@/lib/invoiceFilters";

const today = new Date(2026, 10, 15, 14, 30);
const none: InvoiceListFilters = {
  issuedFrom: "", issuedTo: "", minAmount: "", maxAmount: "", customer: null, overdueOnly: false,
};
const invoice = {
  status: "Approved" as const,
  issue_date: "2026-10-10",
  due_date: "2026-11-10",
  customer_id: "cust-1" as string | null,
  customer_name: "Acme",
  total: 1000 as number | string,
};
const matches = (filters: Partial<InvoiceListFilters>, over: Partial<typeof invoice> = {}) =>
  matchesInvoiceFilters({ ...invoice, ...over }, { ...none, ...filters }, today);

describe("invoice list filters", () => {
  it("keeps every invoice when no filter is set", () => {
    expect(matches({})).toBe(true);
  });

  it("includes both ends of the issue date range", () => {
    expect(matches({ issuedFrom: "2026-10-10", issuedTo: "2026-10-10" })).toBe(true);
    expect(matches({ issuedFrom: "2026-10-11" })).toBe(false);
    expect(matches({ issuedTo: "2026-10-09" })).toBe(false);
  });

  it("includes both ends of the amount range, including totals returned as text", () => {
    expect(matches({ minAmount: "1000", maxAmount: "1000" }, { total: "1000.00" })).toBe(true);
    expect(matches({ minAmount: "1000.01" })).toBe(false);
    expect(matches({ maxAmount: "999.99" })).toBe(false);
    expect(matches({ minAmount: "0" }, { total: 0 })).toBe(true);
  });

  it("matches customers by record, and by name when there is no record", () => {
    expect(matches({ customer: "cust-1" })).toBe(true);
    expect(matches({ customer: "cust-2" })).toBe(false);
    expect(matches({ customer: "name:Acme" }, { customer_id: null })).toBe(true);
    expect(invoiceCustomerOptions([invoice, invoice, { customer_id: null, customer_name: "Aba Stores" }])).toEqual([
      { value: "name:Aba Stores", label: "Aba Stores" },
      { value: "cust-1", label: "Acme" },
    ]);
  });

  it("treats only signed, unpaid sales invoices past their due date as overdue", () => {
    const signed = { ...invoice, status: "Signed" as const };
    expect(isOverdueInvoice(signed, today)).toBe(true);
    expect(isOverdueInvoice({ ...signed, due_date: "2026-11-16" }, today)).toBe(false);
    for (const status of ["Draft", "In Review", "Approved", "Ready", "Submitted", "Validated", "Rejected"] as const) {
      expect(isOverdueInvoice({ ...invoice, status }, today)).toBe(false);
    }
    expect(isOverdueInvoice({ ...signed, amount_paid: signed.total }, today)).toBe(false);
    expect(isOverdueInvoice({ ...signed, amount_paid: 1 }, today)).toBe(true);
    expect(isOverdueInvoice({ ...signed, nrs_payment_status: "PAID" }, today)).toBe(false);
    expect(isOverdueInvoice({ ...signed, invoice_type: "380" }, today)).toBe(false);
    expect(matches({ overdueOnly: true }, { due_date: "2026-12-01" })).toBe(false);
  });
});
